const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const {
  createWorkflowApprovalService
} = require("./src/services/workflowApprovalService");
const {
  createWorkflowExecutionService
} = require("./src/services/workflowExecutionService");

const executionId = new mongoose.Types.ObjectId();
const approverOne = new mongoose.Types.ObjectId();
const approverTwo = new mongoose.Types.ObjectId();
const nonApprover = new mongoose.Types.ObjectId();
const workflowId = new mongoose.Types.ObjectId();

let passedCount = 0;
let failedCount = 0;

const startNode = () => ({
  id: "start",
  type: "start",
  label: "Start",
  position: { x: 0, y: 0 },
  config: {}
});

const approvalNode = (nodeId = "approval") => ({
  id: nodeId,
  type: "approval",
  label: "Approval",
  position: { x: 100, y: 0 },
  config: {
    approvers: [approverOne, approverTwo],
    decision: "all"
  }
});

const taskNode = () => ({
  id: "next",
  type: "task",
  label: "Next",
  position: { x: 200, y: 0 },
  config: {
    action: "none",
    instructions: ""
  }
});

const endNode = () => ({
  id: "end",
  type: "end",
  label: "End",
  position: { x: 300, y: 0 },
  config: {
    result: "completed",
    message: ""
  }
});

const edge = (id, source, target) => ({
  id,
  source,
  target,
  label: ""
});

function clone(value) {
  return value === null || value === undefined
    ? value
    : JSON.parse(JSON.stringify(value));
}

function makeExecution({
  decisionMode = "all",
  approvers = [approverOne, approverTwo],
  nodes = [startNode(), approvalNode(), taskNode(), endNode()],
  edges = [
    edge("start-approval", "start", "approval"),
    edge("approval-next", "approval", "next"),
    edge("next-end", "next", "end")
  ]
} = {}) {
  return {
    _id: String(executionId),
    workflow: String(workflowId),
    workflowVersion: 1,
    workflowSnapshot: {
      name: "Approval service test",
      version: 1,
      nodes,
      edges
    },
    initiatedBy: String(approverOne),
    status: "waiting_for_approval",
    currentNodeId: "approval",
    progress: {
      completedNodes: 1,
      totalNodes: nodes.length,
      percentage: Math.round(100 / nodes.length)
    },
    approvalStates: [{
      nodeId: "approval",
      revision: 0,
      requiredApprovers: approvers.map(String),
      decisionMode,
      responses: [],
      resolution: "unresolved",
      resumeClaimed: false
    }],
    nodeLogs: [
      {
        nodeId: "start",
        nodeType: "start",
        status: "completed",
        timestamp: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString()
      },
      {
        nodeId: "approval",
        nodeType: "approval",
        status: "waiting_for_approval",
        timestamp: new Date().toISOString(),
        startedAt: new Date().toISOString()
      }
    ],
    input: {},
    context: {}
  };
}

function createFakeExecutionModel(initialState, options = {}) {
  let state = clone(initialState);
  const operations = [];
  let clock = new Date("2026-02-01T00:00:00.000Z");
  let injectedConflict = false;

  function getApproval(filter) {
    const item = filter.approvalStates &&
      filter.approvalStates.$elemMatch;
    if (!item) {
      return null;
    }
    return state.approvalStates.find(
      (approval) => approval.nodeId === item.nodeId
    ) || null;
  }

  function matchesStatusAndCurrent(filter) {
    return (
      state &&
      String(filter._id) === String(state._id) &&
      state.status === filter.status &&
      state.currentNodeId === filter.currentNodeId
    );
  }

  function copy() {
    return clone(state);
  }

  function applySetFields(fields) {
    for (const [path, value] of Object.entries(clone(fields))) {
      const segments = path.split(".");
      let target = state;

      for (const segment of segments.slice(0, -1)) {
        if (
          target[segment] === null ||
          typeof target[segment] !== "object" ||
          Array.isArray(target[segment])
        ) {
          target[segment] = {};
        }
        target = target[segment];
      }

      target[segments[segments.length - 1]] = value;
    }
  }

  const model = {
    async findById(id) {
      operations.push({ type: "read", id });
      return state && String(id) === String(state._id) ? copy() : null;
    },

    async findOneAndUpdate(filter, update) {
      operations.push({ type: "update", filter, update });

      if (update.$push && update.$inc) {
        const approval = getApproval(filter);
        const query = filter.approvalStates.$elemMatch;
        const response = update.$push["approvalStates.$.responses"];
        const duplicate = approval &&
          approval.responses.some(
            (entry) => String(entry.user) === String(response.user)
          );
        const required = approval &&
          approval.requiredApprovers.includes(String(response.user));

        if (
          !matchesStatusAndCurrent(filter) ||
          state.workerLease !== undefined ||
          !approval ||
          approval.resolution !== "unresolved" ||
          !required ||
          duplicate ||
          query.resolution !== "unresolved"
        ) {
          return null;
        }

        approval.responses.push(clone(response));
        approval.revision += update.$inc["approvalStates.$.revision"];
        return copy();
      }

      if (
        update.$set &&
        update.$set.approvalStates &&
        filter.approvalStates &&
        filter.approvalStates.$elemMatch
      ) {
        const approval = getApproval(filter);
        const query = filter.approvalStates.$elemMatch;
        if (
          !matchesStatusAndCurrent(filter) ||
          state.workerLease !== undefined ||
          !approval ||
          approval.revision !== query.revision ||
          approval.resolution !== "unresolved" ||
          approval.resumeClaimed !== false
        ) {
          return null;
        }

        if (
          options.injectConcurrentResponseBeforeCas &&
          !injectedConflict &&
          approval.requiredApprovers.includes(String(approverTwo)) &&
          !approval.responses.some(
            (response) => String(response.user) === String(approverTwo)
          )
        ) {
          injectedConflict = true;
          approval.responses.push({
            user: String(approverTwo),
            decision: options.concurrentDecision || "approve",
            respondedAt: clock.toISOString()
          });
          approval.revision += 1;
          return null;
        }

        applySetFields(update.$set);
        for (const key of Object.keys(update.$unset || {})) {
          delete state[key];
        }
        return copy();
      }

      if (Array.isArray(update) && filter.status && filter.status.$in) {
        if (
          !state ||
          String(filter._id) !== String(state._id) ||
          !filter.status.$in.includes(state.status)
        ) {
          return null;
        }
        const lease = state.workerLease;
        if (lease && new Date(lease.expiresAt).getTime() > clock.getTime()) {
          return null;
        }
        const pending = state.status === "pending";
        state.workerLease = {
          token: update[0].$set.workerLease.token,
          expiresAt: new Date(clock.getTime() + 30000).toISOString()
        };
        state.status = "running";
        if (pending) {
          state.startedAt = clock.toISOString();
        }
        return copy();
      }

      if (Array.isArray(update) && filter["workerLease.token"]) {
        if (
          !matchesStatusAndCurrent(filter) ||
          !state.workerLease ||
          state.workerLease.token !== filter["workerLease.token"] ||
          new Date(state.workerLease.expiresAt).getTime() <= clock.getTime()
        ) {
          return null;
        }
        state.workerLease.expiresAt = new Date(
          clock.getTime() + 30000
        ).toISOString();
        return copy();
      }

      if (update.$set && filter["workerLease.token"]) {
        if (
          !matchesStatusAndCurrent(filter) ||
          !state.workerLease ||
          state.workerLease.token !== filter["workerLease.token"] ||
          new Date(state.workerLease.expiresAt).getTime() <= clock.getTime()
        ) {
          return null;
        }
        applySetFields(update.$set);
        for (const key of Object.keys(update.$unset || {})) {
          delete state[key];
        }
        return copy();
      }

      return null;
    }
  };

  return {
    model,
    operations,
    get state() {
      return copy();
    },
    advanceClock(milliseconds) {
      clock = new Date(clock.getTime() + milliseconds);
    }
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
    console.log(`  ${error.message}`);
  }
}

function createApprovalService(fake, now) {
  return createWorkflowApprovalService({
    ExecutionModel: fake.model,
    now: () => new Date(now || "2026-02-01T00:00:00.000Z")
  });
}

async function run() {
  await test("All mode waits for every approval and resumes once", async () => {
    const fake = createFakeExecutionModel(makeExecution({ decisionMode: "all" }));
    const service = createApprovalService(fake);
    const first = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );
    assert.equal(first.status, "waiting_for_approval");
    assert.equal(first.approvalStates[0].revision, 1);
    assert.equal(first.workerLease, undefined);

    const resolved = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverTwo),
      "approve"
    );
    assert.equal(resolved.status, "running");
    assert.equal(resolved.currentNodeId, "next");
    assert.equal(resolved.approvalStates[0].resolution, "approved");
    assert.equal(resolved.approvalStates[0].resumeClaimed, true);
    assert.equal(resolved.nodeLogs.length, 2);
    const approvalLog = resolved.nodeLogs.find((log) => log.nodeId === "approval");
    assert.equal(approvalLog.status, "completed");
    assert.equal(approvalLog.output.decision, "approved");
    assert.deepEqual(resolved.progress, {
      completedNodes: 2,
      totalNodes: 4,
      percentage: 50
    });
  });

  await test("All mode rejection fails immediately with a failed Approval log", async () => {
    const execution = makeExecution({ decisionMode: "all" });
    execution.context = { requestId: "preserved" };
    const fake = createFakeExecutionModel(execution);
    const service = createApprovalService(fake);
    const result = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "reject"
    );
    assert.equal(result.status, "failed");
    assert.ok(result.completedAt);
    assert.equal(result.currentNodeId, "approval");
    assert.equal(result.approvalStates[0].resolution, "rejected");
    assert.equal(result.context.approved, false);
    assert.equal(result.context.requestId, "preserved");
    assert.equal(result.approvalStates[0].resumeClaimed, false);
    assert.equal(result.nodeLogs.length, 2);
    assert.equal(
      result.nodeLogs.find((log) => log.nodeId === "approval").status,
      "failed"
    );
    assert.deepEqual(result.progress, {
      completedNodes: 2,
      totalNodes: 4,
      percentage: 50
    });
  });

  await test("Any mode approves on the first approval", async () => {
    const fake = createFakeExecutionModel(makeExecution({ decisionMode: "any" }));
    const service = createApprovalService(fake);
    const result = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );
    assert.equal(result.status, "running");
    assert.equal(result.currentNodeId, "next");
    assert.equal(result.approvalStates[0].resolution, "approved");
    assert.equal(result.approvalStates[0].responses.length, 1);
  });

  await test("Any mode rejects only after every approver rejects", async () => {
    const fake = createFakeExecutionModel(makeExecution({ decisionMode: "any" }));
    const service = createApprovalService(fake);
    const first = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "reject"
    );
    assert.equal(first.status, "waiting_for_approval");

    const result = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverTwo),
      "reject"
    );
    assert.equal(result.status, "failed");
    assert.equal(result.approvalStates[0].resolution, "rejected");
    assert.equal(
      result.nodeLogs.find((log) => log.nodeId === "approval").status,
      "failed"
    );
  });

  await test("Atomic response filter rejects non-approvers and duplicate node responses", async () => {
    const fake = createFakeExecutionModel(makeExecution({ decisionMode: "all" }));
    const service = createApprovalService(fake);

    await assert.rejects(
      () =>
        service.submitApprovalResponse(
          String(executionId),
          "approval",
          String(nonApprover),
          "approve"
        ),
      /not a required approver/
    );
    await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );
    await assert.rejects(
      () =>
        service.submitApprovalResponse(
          String(executionId),
          "approval",
          String(approverOne),
          "reject"
        ),
      /already responded/
    );

    const responseUpdates = fake.operations.filter(
      (operation) => operation.type === "update" && operation.update.$push
    );
    assert.equal(responseUpdates.length, 3);
    for (const operation of responseUpdates) {
      assert.equal(operation.filter.status, "waiting_for_approval");
      assert.equal(operation.filter.currentNodeId, "approval");
      assert.deepEqual(operation.filter.workerLease, { $exists: false });
      assert.ok(
        operation.filter.approvalStates.$elemMatch.requiredApprovers
      );
      assert.ok(
        operation.filter.approvalStates.$elemMatch.responses.$not.$elemMatch
      );
      assert.equal(
        operation.update.$inc["approvalStates.$.revision"],
        1
      );
    }
  });

  await test("Response after resolution and invalid decisions are rejected", async () => {
    const fake = createFakeExecutionModel(makeExecution({
      decisionMode: "any",
      approvers: [approverOne]
    }));
    const service = createApprovalService(fake);
    await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );
    await assert.rejects(
      () =>
        service.submitApprovalResponse(
          String(executionId),
          "approval",
          String(approverOne),
          "reject"
        ),
      /not waiting for an approval response/
    );
    await assert.rejects(
      () =>
        service.submitApprovalResponse(
          String(executionId),
          "approval",
          String(approverTwo),
          "yes"
        ),
      /must be approve or reject/
    );
  });

  await test("CAS retries against the latest response revision", async () => {
    const alreadyApproved = makeExecution({ decisionMode: "all" });
    alreadyApproved.approvalStates[0].responses.push({
      user: String(approverTwo),
      decision: "approve",
      respondedAt: "2026-01-31T23:59:00.000Z"
    });
    alreadyApproved.approvalStates[0].revision = 1;
    const finalApprovalFake = createFakeExecutionModel(alreadyApproved);
    const finalApprovalService = createApprovalService(finalApprovalFake);
    const finalApproval = await finalApprovalService.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );

    assert.equal(finalApproval.status, "running");
    assert.equal(finalApproval.currentNodeId, "next");
    assert.equal(finalApproval.approvalStates[0].revision, 2);
    assert.equal(finalApproval.approvalStates[0].resolution, "approved");
    assert.equal(
      finalApproval.nodeLogs.filter((log) => log.nodeId === "approval").length,
      1
    );
    assert.equal(
      finalApprovalFake.operations.filter(
        (operation) =>
          operation.type === "update" &&
          operation.update.$set &&
          operation.update.$set.approvalStates
      ).length,
      1
    );

    const fake = createFakeExecutionModel(
      makeExecution({ decisionMode: "any" }),
      {
        injectConcurrentResponseBeforeCas: true,
        concurrentDecision: "reject"
      }
    );
    const service = createApprovalService(fake);
    const result = await service.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );

    assert.equal(result.status, "running");
    assert.equal(result.approvalStates[0].revision, 2);
    assert.equal(result.approvalStates[0].responses.length, 2);
    assert.equal(result.approvalStates[0].resolution, "approved");
    assert.equal(result.currentNodeId, "next");
    assert.equal(
      result.approvalStates[0].responses.find(
        (response) => String(response.user) === String(approverTwo)
      ).decision,
      "reject"
    );
    const casUpdates = fake.operations.filter(
      (operation) =>
        operation.type === "update" &&
        operation.update.$set &&
        operation.update.$set.approvalStates
    );
    assert.equal(casUpdates.length, 2);
    assert.equal(
      casUpdates[0].filter.approvalStates.$elemMatch.revision,
      1
    );
    assert.equal(
      casUpdates[1].filter.approvalStates.$elemMatch.revision,
      2
    );
    assert.ok(
      fake.operations.filter((operation) => operation.type === "read").length >= 3
    );
  });

  await test("Concurrent approvers produce one resolution and one log entry", async () => {
    const fake = createFakeExecutionModel(makeExecution({ decisionMode: "all" }));
    const service = createApprovalService(fake);
    const results = await Promise.all([
      service.submitApprovalResponse(
        String(executionId),
        "approval",
        String(approverOne),
        "approve"
      ),
      service.submitApprovalResponse(
        String(executionId),
        "approval",
        String(approverTwo),
        "approve"
      )
    ]);

    assert.ok(results.every((result) => result.status === "running"));
    assert.equal(fake.state.approvalStates[0].responses.length, 2);
    assert.equal(fake.state.approvalStates[0].resolution, "approved");
    assert.equal(
      fake.state.nodeLogs.filter((log) => log.nodeId === "approval").length,
      1
    );
    assert.equal(fake.state.currentNodeId, "next");
  });

  await test("Approval result drives a Boolean Condition after resuming", async () => {
    const execution = makeExecution({
      decisionMode: "any",
      approvers: [approverOne],
      nodes: [
        startNode(),
        approvalNode(),
        {
          id: "condition",
          type: "condition",
          label: "Approved?",
          position: { x: 200, y: 0 },
          config: {
            match: "all",
            rules: [{
              field: "approved",
              operator: "equals",
              value: true
            }]
          }
        },
        { ...endNode(), id: "approved-end" },
        { ...endNode(), id: "rejected-end" }
      ],
      edges: [
        edge("start-approval", "start", "approval"),
        edge("approval-condition", "approval", "condition"),
        { ...edge("condition-approved", "condition", "approved-end"), branch: true },
        { ...edge("condition-rejected", "condition", "rejected-end"), branch: false }
      ]
    });
    execution.context = { requestId: "preserved" };
    const fake = createFakeExecutionModel(execution);
    const approvalService = createApprovalService(fake);
    const approved = await approvalService.submitApprovalResponse(
      String(executionId),
      "approval",
      String(approverOne),
      "approve"
    );
    assert.equal(approved.workerLease, undefined);
    assert.equal(approved.currentNodeId, "condition");
    assert.equal(approved.context.approved, true);
    assert.equal(approved.context.requestId, "preserved");

    const runner = createWorkflowExecutionService({
      ExecutionModel: fake.model,
      createToken: () => "fresh-resume-token"
    });
    const completed = await runner.executeExecution(String(executionId));
    assert.equal(completed.status, "completed");
    assert.equal(completed.workerLease, undefined);
    assert.equal(completed.currentNodeId, "approved-end");
    assert.equal(completed.progress.completedNodes, 5);
    assert.equal(completed.progress.totalNodes, 5);
    assert.equal(completed.progress.percentage, 100);
    assert.equal(
      completed.nodeLogs.find((log) => log.nodeId === "condition").output.branch,
      true
    );
    assert.equal(
      completed.nodeLogs.find((log) => log.nodeId === "approved-end").status,
      "completed"
    );
    assert.equal(
      completed.nodeLogs.find((log) => log.nodeId === "rejected-end").status,
      "skipped"
    );
    assert.equal(
      completed.nodeLogs.filter((log) => log.nodeId === "approval").length,
      1
    );
    const claim = fake.operations.find(
      (operation) =>
        operation.type === "update" &&
        Array.isArray(operation.update) &&
        operation.filter.status.$in
    );
    assert.equal(
      claim.update[0].$set.workerLease.token,
      "fresh-resume-token"
    );
  });

  await test("Bad successor or missing waiting log does not resolve approval", async () => {
    const noSuccessor = makeExecution({
      decisionMode: "any",
      approvers: [approverOne],
      edges: [
        edge("start-approval", "start", "approval"),
        { ...edge("approval-next", "approval", "next"), branch: true },
        edge("next-end", "next", "end")
      ]
    });
    const invalidTraversalFake = createFakeExecutionModel(noSuccessor);
    const invalidTraversalService = createApprovalService(invalidTraversalFake);
    await assert.rejects(
      () =>
        invalidTraversalService.submitApprovalResponse(
          String(executionId),
          "approval",
          String(approverOne),
          "approve"
        ),
      /exactly one valid normal successor/
    );
    assert.equal(
      invalidTraversalFake.state.approvalStates[0].resolution,
      "unresolved"
    );

    const noLog = makeExecution({
      decisionMode: "any",
      approvers: [approverOne]
    });
    noLog.nodeLogs = noLog.nodeLogs.filter((log) => log.nodeId !== "approval");
    const missingLogFake = createFakeExecutionModel(noLog);
    const missingLogService = createApprovalService(missingLogFake);
    await assert.rejects(
      () =>
        missingLogService.submitApprovalResponse(
          String(executionId),
          "approval",
          String(approverOne),
          "approve"
        ),
      /exactly one waiting log/
    );
  });

  console.log(`Test summary: ${passedCount} passed, ${failedCount} failed`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

run();
