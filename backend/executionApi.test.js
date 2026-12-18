const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const {
  createExecutionController
} = require("./src/controllers/executionController");
const {
  createApprovalController
} = require("./src/controllers/approvalController");
const {
  createExecutionRouter
} = require("./src/routes/executionRoutes");
const {
  createApprovalRouter
} = require("./src/routes/approvalRoutes");
const {
  jsonBodyParser,
  errorHandler
} = require("./src/middleware/apiMiddleware");

const userId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const workflowId = new mongoose.Types.ObjectId();
const executionId = new mongoose.Types.ObjectId();
let passedCount = 0;
let failedCount = 0;

function makeExecution(overrides = {}) {
  return {
    _id: executionId,
    workflow: workflowId,
    workflowVersion: 3,
    workflowSnapshot: { name: "Purchase review" },
    initiatedBy: userId,
    status: "waiting_for_approval",
    currentNodeId: "approval",
    progress: { completedNodes: 1, totalNodes: 4, percentage: 25 },
    nodeLogs: [{ nodeId: "start", nodeType: "start", status: "completed" }],
    approvalStates: [
      {
        nodeId: "approval",
        revision: 1,
        requiredApprovers: [userId, otherUserId],
        decisionMode: "all",
        resolution: "unresolved",
        responses: []
      },
      {
        nodeId: "other-approval",
        revision: 0,
        requiredApprovers: [otherUserId],
        decisionMode: "any",
        resolution: "unresolved",
        responses: []
      }
    ],
    workerLease: {
      token: "secret-worker-lease-token",
      expiresAt: new Date("2026-01-01T00:00:30.000Z")
    },
    input: { confidential: "not returned by the execution API" },
    context: { confidential: "not returned by the execution API" },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:01.000Z"),
    ...overrides
  };
}

function queryFor(value, operations = []) {
  const query = {
    select(fields) {
      operations.push({ type: "select", fields });
      return this;
    },
    sort(sort) {
      operations.push({ type: "sort", sort });
      return this;
    },
    skip(count) {
      operations.push({ type: "skip", count });
      return this;
    },
    limit(count) {
      operations.push({ type: "limit", count });
      return this;
    },
    lean() {
      return Promise.resolve(value);
    }
  };
  return query;
}

function createApp({
  executionController,
  approvalController
}) {
  const app = express();
  app.use(jsonBodyParser);
  const authenticateForTest = (req, res, next) => {
    if (req.get("authorization") !== "Bearer test-token") {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }
    req.user = { _id: userId };
    return next();
  };
  app.use(
    "/api/executions",
    createExecutionRouter({
      authenticateMiddleware: authenticateForTest,
      controller: executionController
    })
  );
  app.use(
    "/api/approvals",
    createApprovalRouter({
      authenticateMiddleware: authenticateForTest,
      controller: approvalController
    })
  );
  app.use(errorHandler);
  return app;
}

async function withServer(app, callback) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

async function request(baseUrl, path, {
  method = "GET",
  body,
  rawBody,
  authenticated = true
} = {}) {
  const headers = { connection: "close" };
  if (authenticated) headers.authorization = "Bearer test-token";
  const requestBody = rawBody === undefined
    ? body === undefined ? undefined : JSON.stringify(body)
    : rawBody;
  if (requestBody !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(requestBody === undefined ? {} : { body: requestBody })
  });
  return {
    status: response.status,
    body: await response.json()
  };
}

async function test(name, callback) {
  try {
    await callback();
    passedCount += 1;
    console.log(`PASS - ${name}`);
  } catch (error) {
    failedCount += 1;
    process.exitCode = 1;
    console.log(`FAIL - ${name}`);
    console.log(`  ${error.stack || error.message}`);
  }
}

async function run() {
  await test("execution routes require authentication and start using service signatures", async () => {
    const calls = [];
    const document = makeExecution({ status: "completed" });
    const controller = createExecutionController({
      executionService: {
        async startExecution(...args) {
          calls.push(["startExecution", ...args]);
          return document;
        },
        async executeExecution(...args) {
          calls.push(["executeExecution", ...args]);
          return document;
        }
      }
    });
    const app = createApp({ executionController: controller });

    await withServer(app, async (baseUrl) => {
      const unauthorized = await request(baseUrl, "/api/executions", {
        method: "POST",
        authenticated: false,
        body: { workflowId: String(workflowId) }
      });
      assert.equal(unauthorized.status, 401);
      assert.equal(calls.length, 0);

      const started = await request(baseUrl, "/api/executions", {
        method: "POST",
        body: {
          workflowId: String(workflowId),
          input: { amount: 25 }
        }
      });
      assert.equal(started.status, 201);
      assert.deepEqual(calls, [
        ["startExecution", String(workflowId), userId, { amount: 25 }],
        ["executeExecution", String(executionId)]
      ]);
      assert.equal(started.body.execution.status, "completed");
      assert.equal("workerLease" in started.body.execution, false);
      assert.equal("input" in started.body.execution, false);
      assert.equal("context" in started.body.execution, false);
      assert.equal(JSON.stringify(started.body).includes("secret-worker-lease-token"), false);
    });
  });

  await test("execution start rejects invalid payloads and maps unpublished or unowned workflows", async () => {
    let startCalls = 0;
    const app = createApp({
      executionController: createExecutionController({
        executionService: {
          async startExecution() {
            startCalls += 1;
            const error = new Error("A published workflow owned by the initiator was not found.");
            error.code = "PUBLISHED_WORKFLOW_NOT_FOUND";
            error.name = "WorkflowExecutionError";
            throw error;
          },
          async executeExecution() {
            throw new Error("Must not execute without a created execution.");
          }
        }
      })
    });

    await withServer(app, async (baseUrl) => {
      const invalid = await request(baseUrl, "/api/executions", {
        method: "POST",
        body: { workflowId: String(workflowId), input: [] }
      });
      assert.equal(invalid.status, 400);
      assert.equal(startCalls, 0);

      const unexpected = await request(baseUrl, "/api/executions", {
        method: "POST",
        body: { workflowId: String(workflowId), owner: String(otherUserId) }
      });
      assert.equal(unexpected.status, 400);
      assert.equal(startCalls, 0);

      const notOwned = await request(baseUrl, "/api/executions", {
        method: "POST",
        body: { workflowId: String(workflowId) }
      });
      assert.equal(notOwned.status, 404);
      assert.equal(notOwned.body.code, "PUBLISHED_WORKFLOW_NOT_FOUND");
      assert.equal(startCalls, 1);
    });
  });

  await test("execution listing validates pagination and scopes results to initiators or approvers", async () => {
    const operations = [];
    let capturedFilter;
    const model = {
      find(filter) {
        capturedFilter = filter;
        return queryFor([makeExecution()], operations);
      },
      countDocuments(filter) {
        assert.deepEqual(filter, capturedFilter);
        return Promise.resolve(21);
      }
    };
    const app = createApp({
      executionController: createExecutionController({ ExecutionModel: model })
    });

    await withServer(app, async (baseUrl) => {
      const invalid = await request(baseUrl, "/api/executions?page=0&limit=101");
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.code, "INVALID_PAGINATION");

      const listed = await request(baseUrl, "/api/executions?page=2&limit=10");
      assert.equal(listed.status, 200);
      assert.equal(listed.body.total, 21);
      assert.equal(listed.body.pages, 3);
      assert.equal(listed.body.executions.length, 1);
      assert.deepEqual(capturedFilter, {
        $or: [
          { initiatedBy: userId },
          { "approvalStates.requiredApprovers": userId }
        ]
      });
      assert.ok(operations.some((operation) => operation.type === "skip" && operation.count === 10));
      assert.ok(operations.some((operation) => operation.type === "limit" && operation.count === 10));
      assert.ok(operations.some((operation) => operation.type === "select" && !operation.fields.includes("workerLease")));
      assert.equal("workerLease" in listed.body.executions[0], false);
    });
  });

  await test("execution detail hides records from unrelated users and redacts other approval identities", async () => {
    let document = makeExecution({
      initiatedBy: otherUserId,
      approvalStates: [
        {
          nodeId: "approval",
          revision: 2,
          requiredApprovers: [userId, otherUserId],
          decisionMode: "all",
          resolution: "unresolved",
          responses: [{ user: otherUserId, decision: "approve" }]
        },
        {
          nodeId: "other-approval",
          revision: 0,
          requiredApprovers: [otherUserId],
          decisionMode: "any",
          resolution: "unresolved",
          responses: []
        }
      ]
    });
    const model = {
      findById(id) {
        assert.equal(String(id), String(executionId));
        return queryFor(document);
      }
    };
    const app = createApp({
      executionController: createExecutionController({ ExecutionModel: model })
    });

    await withServer(app, async (baseUrl) => {
      let result = await request(baseUrl, `/api/executions/${executionId}`);
      assert.equal(result.status, 200);
      assert.equal(result.body.execution.approvalStates.length, 1);
      assert.equal(result.body.execution.approvalStates[0].nodeId, "approval");
      assert.equal(result.body.execution.approvalStates[0].currentUserResponse, null);
      assert.equal(JSON.stringify(result.body).includes(String(otherUserId)), false);
      assert.equal("workerLease" in result.body.execution, false);

      document = makeExecution({ initiatedBy: otherUserId, approvalStates: [] });
      result = await request(baseUrl, `/api/executions/${executionId}`);
      assert.equal(result.status, 404);
    });
  });

  await test("pending approvals include only the current user's unresolved unsubmitted task", async () => {
    const pending = makeExecution();
    const alreadyResponded = makeExecution({
      _id: new mongoose.Types.ObjectId(),
      currentNodeId: "approval",
      approvalStates: [{
        nodeId: "approval",
        revision: 1,
        requiredApprovers: [userId],
        decisionMode: "all",
        resolution: "unresolved",
        responses: [{ user: userId, decision: "approve" }]
      }]
    });
    const othersOnly = makeExecution({
      _id: new mongoose.Types.ObjectId(),
      approvalStates: [{
        nodeId: "approval",
        revision: 0,
        requiredApprovers: [otherUserId],
        decisionMode: "any",
        resolution: "unresolved",
        responses: []
      }]
    });
    let capturedFilter;
    const model = {
      find(filter) {
        capturedFilter = filter;
        return queryFor([pending, alreadyResponded, othersOnly]);
      }
    };
    const app = createApp({
      approvalController: createApprovalController({ ExecutionModel: model })
    });

    await withServer(app, async (baseUrl) => {
      const result = await request(baseUrl, "/api/approvals/pending");
      assert.equal(result.status, 200);
      assert.equal(result.body.approvals.length, 1);
      assert.equal(result.body.approvals[0].executionId, String(executionId));
      assert.equal(result.body.approvals[0].nodeId, "approval");
      assert.equal("requiredApprovers" in result.body.approvals[0], false);
      assert.equal("responses" in result.body.approvals[0], false);
      assert.equal(JSON.stringify(result.body).includes(String(otherUserId)), false);
      assert.equal(JSON.stringify(result.body).includes("secret-worker-lease-token"), false);
      assert.equal(capturedFilter.status, "waiting_for_approval");
      assert.deepEqual(
        capturedFilter.approvalStates.$elemMatch.requiredApprovers,
        userId
      );
    });
  });

  await test("approval responses validate decisions, call service with exact arguments, and map conflicts", async () => {
    const calls = [];
    let serviceError = null;
    const approvalController = createApprovalController({
      approvalService: {
        async submitApprovalResponse(...args) {
          calls.push(args);
          if (serviceError) throw serviceError;
          return makeExecution();
        }
      }
    });
    const app = createApp({ approvalController });

    await withServer(app, async (baseUrl) => {
      let result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approval/respond`,
        { method: "POST", body: { decision: "yes" } }
      );
      assert.equal(result.status, 400);
      assert.equal(result.body.code, "INVALID_DECISION");
      assert.equal(calls.length, 0);

      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approval/respond`,
        { method: "POST", body: { decision: "approve" } }
      );
      assert.equal(result.status, 200);
      assert.deepEqual(calls[0], [String(executionId), "approval", userId, "approve"]);
      assert.equal("workerLease" in result.body.execution, false);

      serviceError = Object.assign(new Error("User is not a required approver for this node."), {
        code: "NOT_AN_APPROVER",
        name: "WorkflowApprovalError"
      });
      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approval/respond`,
        { method: "POST", body: { decision: "reject" } }
      );
      assert.equal(result.status, 403);
      assert.equal(result.body.code, "NOT_AN_APPROVER");

      serviceError = Object.assign(new Error("User has already responded."), {
        code: "DUPLICATE_RESPONSE",
        name: "WorkflowApprovalError"
      });
      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approval/respond`,
        { method: "POST", body: { decision: "reject" } }
      );
      assert.equal(result.status, 409);
      assert.equal(result.body.code, "DUPLICATE_RESPONSE");

      serviceError = Object.assign(new Error("simulated database failure"), {
        code: 11000
      });
      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approval/respond`,
        { method: "POST", body: { decision: "reject" } }
      );
      assert.equal(result.status, 500);
      assert.equal(result.body.message, "Internal server error");
      assert.equal("code" in result.body, false);
      assert.equal(JSON.stringify(result.body).includes("simulated database failure"), false);
    });
  });

  await test("approved responses resume and return the latest execution state", async () => {
    const resumeCalls = [];
    let resumedExecution = makeExecution({
      status: "completed",
      currentNodeId: "end",
      approvalStates: [{
        nodeId: "approved-node",
        revision: 1,
        requiredApprovers: [userId],
        decisionMode: "all",
        resolution: "approved",
        responses: [{ user: userId, decision: "approve" }]
      }]
    });
    const controller = createApprovalController({
      approvalService: {
        async submitApprovalResponse(execution, nodeId, approver, decision) {
          if (nodeId === "conflict-node") {
            throw Object.assign(new Error("Approval response conflicted."), {
              code: "DUPLICATE_RESPONSE",
              name: "WorkflowApprovalError"
            });
          }
          const rejected = decision === "reject";
          return makeExecution({
            status: rejected ? "failed" : "running",
            currentNodeId: rejected ? "approved-node" : "next",
            approvalStates: [{
              nodeId,
              revision: 1,
              requiredApprovers: [approver],
              decisionMode: "all",
              resolution: rejected ? "rejected" : "approved",
              responses: [{ user: approver, decision }]
            }]
          });
        }
      },
      executionService: {
        async executeExecution(id) {
          resumeCalls.push(id);
          return resumedExecution;
        }
      }
    });
    const app = createApp({ approvalController: controller });

    await withServer(app, async (baseUrl) => {
      let result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approved-node/respond`,
        { method: "POST", body: { decision: "approve" } }
      );
      assert.equal(result.status, 200);
      assert.equal(result.body.execution.status, "completed");
      assert.equal(result.body.execution.currentNodeId, "end");
      assert.deepEqual(resumeCalls, [String(executionId)]);

      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/rejected-node/respond`,
        { method: "POST", body: { decision: "reject" } }
      );
      assert.equal(result.status, 200);
      assert.equal(result.body.execution.status, "failed");
      assert.deepEqual(resumeCalls, [String(executionId)]);

      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/conflict-node/respond`,
        { method: "POST", body: { decision: "approve" } }
      );
      assert.equal(result.status, 409);
      assert.equal(result.body.code, "DUPLICATE_RESPONSE");
      assert.deepEqual(resumeCalls, [String(executionId)]);

      resumedExecution = makeExecution({
        status: "waiting_for_approval",
        currentNodeId: "next-approval",
        approvalStates: [
          {
            nodeId: "approved-node",
            revision: 1,
            requiredApprovers: [userId],
            decisionMode: "all",
            resolution: "approved",
            responses: [{ user: userId, decision: "approve" }]
          },
          {
            nodeId: "next-approval",
            revision: 0,
            requiredApprovers: [otherUserId],
            decisionMode: "any",
            resolution: "unresolved",
            responses: []
          }
        ]
      });
      result = await request(
        baseUrl,
        `/api/approvals/${executionId}/approved-node/respond`,
        { method: "POST", body: { decision: "approve" } }
      );
      assert.equal(result.status, 200);
      assert.equal(result.body.execution.status, "waiting_for_approval");
      assert.equal(result.body.execution.currentNodeId, "next-approval");
      assert.deepEqual(resumeCalls, [
        String(executionId),
        String(executionId)
      ]);
    });
  });

  await test("central API middleware returns 413 for oversized JSON and preserves malformed JSON 400", async () => {
    const app = createApp({
      executionController: createExecutionController({
        executionService: {
          async startExecution() {
            throw new Error("Oversized body must not reach the controller.");
          },
          async executeExecution() {
            throw new Error("Execution must not start.");
          }
        }
      })
    });

    await withServer(app, async (baseUrl) => {
      const oversized = await request(baseUrl, "/api/executions", {
        method: "POST",
        authenticated: false,
        rawBody: JSON.stringify({
          workflowId: String(workflowId),
          input: { content: "x".repeat(1024 * 1024) }
        })
      });
      assert.equal(oversized.status, 413);
      assert.equal(oversized.body.message, "Request body is too large");

      const malformed = await request(baseUrl, "/api/executions", {
        method: "POST",
        authenticated: false,
        rawBody: '{"workflowId":'
      });
      assert.equal(malformed.status, 400);
      assert.equal(malformed.body.message, "Malformed JSON request body");
    });
  });
}

run().then(() => {
  console.log(`${passedCount} passed, ${failedCount} failed`);
});
