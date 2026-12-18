const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Workflow = require("./src/models/Workflow");
const {
  createWorkflowExecutionService,
  evaluateCondition,
  LEASE_SECONDS
} = require("./src/services/workflowExecutionService");

const owner = new mongoose.Types.ObjectId();
const workflowId = new mongoose.Types.ObjectId();
const executionId = new mongoose.Types.ObjectId();

let passedCount = 0;
let failedCount = 0;

const startNode = (id = "start") => ({
  id,
  type: "start",
  label: "Start",
  position: { x: 0, y: 0 },
  config: {}
});

const taskNode = (id, config = {}) => ({
  id,
  type: "task",
  label: `Task ${id}`,
  position: { x: 100, y: 0 },
  config: {
    action: "none",
    instructions: "",
    ...config
  }
});

const approvalNode = (id, approvers = [owner]) => ({
  id,
  type: "approval",
  label: `Approval ${id}`,
  position: { x: 200, y: 0 },
  config: {
    approvers,
    decision: "all"
  }
});

const conditionNode = (id, rules, match = "all") => ({
  id,
  type: "condition",
  label: `Condition ${id}`,
  position: { x: 200, y: 0 },
  config: { rules, match }
});

const endNode = (id, result = "completed") => ({
  id,
  type: "end",
  label: `End ${id}`,
  position: { x: 400, y: 0 },
  config: { result, message: "" }
});

const edge = (id, source, target, branch) => ({
  id,
  source,
  target,
  label: "",
  ...(branch === undefined ? {} : { branch })
});

function createWorkflow(nodes, edges, overrides = {}) {
  return new Workflow({
    _id: workflowId,
    name: "Published test workflow",
    owner,
    status: "published",
    version: 1,
    nodes,
    edges,
    ...overrides
  });
}

function jsonClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createHarness(workflow, options = {}) {
  let state = null;
  const operations = [];
  let clock = new Date("2026-01-01T00:00:00.000Z");
  let sequence = 0;

  const workflowModel = {
    async findOne(filter) {
      operations.push({ type: "workflowLookup", filter });
      if (
        String(filter._id) === String(workflow._id) &&
        String(filter.owner) === String(workflow.owner) &&
        filter.status === "published" &&
        workflow.status === "published"
      ) {
        return workflow;
      }
      return null;
    }
  };

  function hasValidLease(filter) {
    const lease = state && state.workerLease;
    if (
      !state ||
      String(filter._id) !== String(state._id) ||
      state.status !== filter.status ||
      String(state.currentNodeId) !== String(filter.currentNodeId) ||
      !lease ||
      lease.token !== filter["workerLease.token"]
    ) {
      return false;
    }

    const expiry = new Date(lease.expiresAt);
    return expiry.getTime() > clock.getTime();
  }

  function copyState() {
    return state === null ? null : jsonClone(state);
  }

  const executionModel = {
    async create(document) {
      state = jsonClone({
        _id: executionId,
        ...document,
        createdAt: clock,
        updatedAt: clock
      });
      operations.push({ type: "create", document: copyState() });
      return copyState();
    },

    async findOneAndUpdate(filter, update, queryOptions = {}) {
      operations.push({ type: "update", filter, update, options: queryOptions });

      if (
        Array.isArray(update) &&
        filter.status &&
        Array.isArray(filter.status.$in)
      ) {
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
          expiresAt: new Date(clock.getTime() + LEASE_SECONDS * 1000)
        };
        state.status = "running";
        if (pending) {
          state.startedAt = clock;
        }
        return copyState();
      }

      if (
        Array.isArray(update) &&
        filter["workerLease.token"] &&
        filter.currentNodeId
      ) {
        if (!hasValidLease(filter)) {
          return null;
        }
        state.workerLease.expiresAt = new Date(
          clock.getTime() + LEASE_SECONDS * 1000
        );
        return copyState();
      }

      if (options.takeOverBeforeCommit && update && update.$set) {
        state.workerLease = {
          token: "replacement-worker",
          expiresAt: new Date(clock.getTime() + LEASE_SECONDS * 1000)
        };
      }

      if (options.expireBeforeCommit && update && update.$set) {
        state.workerLease.expiresAt = new Date(clock.getTime() - 1);
      }

      if (!hasValidLease(filter)) {
        return null;
      }

      Object.assign(state, jsonClone(update.$set || {}));
      for (const key of Object.keys(update.$unset || {})) {
        delete state[key];
      }
      return copyState();
    }
  };

  const service = createWorkflowExecutionService({
    WorkflowModel: workflowModel,
    ExecutionModel: executionModel,
    now: () => new Date(clock),
    createToken: () => `worker-token-${++sequence}`
  });

  return {
    service,
    operations,
    get state() {
      return copyState();
    },
    set state(value) {
      state = jsonClone(value);
    },
    mutateState(mutator) {
      const current = copyState();
      mutator(current);
      state = jsonClone(current);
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

async function start(harness, input = {}) {
  return harness.service.startExecution(
    String(workflowId),
    String(owner),
    input
  );
}

async function run() {
  await test("Only published workflows owned by the initiator can start", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow);
    const result = await start(harness, { requestId: "req-1" });
    assert.equal(result.status, "pending");
    assert.equal(result.currentNodeId, "start");
    assert.equal(result.progress.totalNodes, 2);
    assert.deepEqual(result.input, { requestId: "req-1" });
    assert.equal(harness.operations[0].filter.status, "published");
    assert.equal(String(harness.operations[0].filter.owner), String(owner));

    const missingOwnerHarness = createHarness(workflow);
    await assert.rejects(
      () =>
        missingOwnerHarness.service.startExecution(
          String(workflowId),
          String(new mongoose.Types.ObjectId()),
          {}
        ),
      /published workflow owned by the initiator/
    );
  });

  await test("Execution uses an immutable snapshot, not later Workflow edits", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow);
    const result = await start(harness);
    workflow.nodes[1].config.result = "failure";
    const finished = await harness.service.executeExecution(String(result._id));
    assert.equal(finished.status, "completed");
    assert.equal(finished.workflowSnapshot.nodes[1].config.result, "completed");
  });

  await test("Task update_status traverses snapshot sequentially and completes once", async () => {
    const workflow = createWorkflow(
      [
        startNode(),
        taskNode("status", {
          action: "update_status",
          statusValue: "  ready "
        }),
        endNode("end")
      ],
      [
        edge("start-status", "start", "status"),
        edge("status-end", "status", "end")
      ]
    );
    const harness = createHarness(workflow);
    const created = await start(harness, { record: { id: 8 } });
    const result = await harness.service.executeExecution(String(created._id));

    assert.equal(result.status, "completed");
    assert.equal(result.context.status, "ready");
    assert.deepEqual(
      result.nodeLogs.map((log) => [log.nodeId, log.status]),
      [
        ["start", "completed"],
        ["status", "completed"],
        ["end", "completed"]
      ]
    );
    assert.deepEqual(result.progress, {
      completedNodes: 3,
      totalNodes: 3,
      percentage: 100
    });
    assert.equal(result.nodeLogs.length, new Set(result.nodeLogs.map((log) => log.nodeId)).size);
    assert.equal(result.workerLease, undefined);
  });

  await test("Task assign writes only the configured assignee into context", async () => {
    const assignee = new mongoose.Types.ObjectId();
    const workflow = createWorkflow(
      [
        startNode(),
        taskNode("assign", { action: "assign", assignee }),
        endNode("end")
      ],
      [
        edge("start-assign", "start", "assign"),
        edge("assign-end", "assign", "end")
      ]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    const result = await harness.service.executeExecution(String(created._id));
    assert.equal(result.context.assignments.assign, String(assignee));
  });

  await test("Condition selects one branch and counts unique skipped nodes", async () => {
    const workflow = createWorkflow(
      [
        startNode(),
        conditionNode("condition", [{
          field: "approval.allowed",
          operator: "equals",
          value: true
        }]),
        taskNode("yes"),
        taskNode("no"),
        endNode("yes-end"),
        endNode("no-end")
      ],
      [
        edge("start-condition", "start", "condition"),
        edge("condition-yes", "condition", "yes", true),
        edge("condition-no", "condition", "no", false),
        edge("yes-end-edge", "yes", "yes-end"),
        edge("no-end-edge", "no", "no-end")
      ]
    );
    const harness = createHarness(workflow);
    const created = await start(harness, { approval: { allowed: true } });
    const result = await harness.service.executeExecution(String(created._id));
    const logs = new Map(result.nodeLogs.map((log) => [log.nodeId, log]));

    assert.equal(result.status, "completed");
    assert.equal(logs.get("yes").status, "completed");
    assert.equal(logs.get("yes-end").status, "completed");
    assert.equal(logs.get("no").status, "skipped");
    assert.equal(logs.get("no-end").status, "skipped");
    assert.equal(logs.get("condition").output.branch, true);
    assert.deepEqual(result.progress, {
      completedNodes: 6,
      totalNodes: 6,
      percentage: 100
    });
    assert.equal(result.nodeLogs.length, 6);
  });

  await test("Approval pauses with structured state and releases its worker lease", async () => {
    const secondApprover = new mongoose.Types.ObjectId();
    const workflow = createWorkflow(
      [
        startNode(),
        approvalNode("approval", [owner, secondApprover]),
        endNode("end")
      ],
      [
        edge("start-approval", "start", "approval"),
        edge("approval-end", "approval", "end")
      ]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    const result = await harness.service.executeExecution(String(created._id));

    assert.equal(result.status, "waiting_for_approval");
    assert.equal(result.currentNodeId, "approval");
    assert.equal(result.workerLease, undefined);
    assert.deepEqual(result.approvalStates[0].requiredApprovers, [
      String(owner),
      String(secondApprover)
    ]);
    assert.equal(result.approvalStates[0].resolution, "unresolved");
    assert.equal(result.nodeLogs.find((log) => log.nodeId === "approval").status, "waiting_for_approval");
    assert.equal(
      result.nodeLogs.find((log) => log.nodeId === "approval").completedAt,
      undefined
    );
  });

  await test("End failure marks the node and execution failed", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end", "failure")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    const result = await harness.service.executeExecution(String(created._id));
    assert.equal(result.status, "failed");
    assert.ok(result.completedAt);
    assert.equal(result.nodeLogs.find((log) => log.nodeId === "end").status, "failed");
  });

  await test("Unsupported runtime Task action fails safely without executing code", async () => {
    const workflow = createWorkflow(
      [
        startNode(),
        taskNode("task"),
        endNode("end")
      ],
      [
        edge("start-task", "start", "task"),
        edge("task-end", "task", "end")
      ]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    harness.mutateState((state) => {
      state.workflowSnapshot.nodes.find((node) => node.id === "task").config.action =
        "execute_code";
    });
    const result = await harness.service.executeExecution(String(created._id));
    const failedTask = result.nodeLogs.find((log) => log.nodeId === "task");
    assert.equal(result.status, "failed");
    assert.equal(failedTask.status, "failed");
    assert.equal(failedTask.error.code, "UNSUPPORTED_TASK_ACTION");
    assert.doesNotMatch(failedTask.error.message, /execute_code/);
  });

  await test("Missing current snapshot node fails safely", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    harness.mutateState((state) => {
      state.status = "running";
      state.startedAt = new Date().toISOString();
      state.currentNodeId = "missing";
    });
    const result = await harness.service.executeExecution(String(created._id));
    assert.equal(result.status, "failed");
    assert.ok(result.completedAt);
  });

  await test("Expired leases can be taken over and every step is fenced", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    harness.mutateState((state) => {
      state.status = "running";
      state.startedAt = new Date().toISOString();
      state.workerLease = {
        token: "expired-worker",
        expiresAt: new Date("2020-01-01T00:00:00.000Z").toISOString()
      };
    });

    const result = await harness.service.executeExecution(String(created._id));
    assert.equal(result.status, "completed");
    const claim = harness.operations.find(
      (operation) =>
        operation.type === "update" &&
        Array.isArray(operation.update) &&
        operation.filter.status.$in
    );
    assert.ok(claim);
    assert.ok(claim.filter.$or.some((entry) => entry.$expr));
    assert.equal(claim.options.updatePipeline, true);
    assert.equal(
      claim.update[0].$set.workerLease.expiresAt.$dateAdd.amount,
      30
    );

    const guardedUpdates = harness.operations.filter(
      (operation) =>
        operation.type === "update" &&
        operation.filter["workerLease.token"]
    );
    assert.ok(guardedUpdates.length > 0);
    const leaseRenewals = guardedUpdates.filter((operation) =>
      Array.isArray(operation.update)
    );
    assert.ok(leaseRenewals.length > 0);
    for (const renewal of leaseRenewals) {
      assert.equal(renewal.options.updatePipeline, true);
    }
    assert.deepEqual(
      guardedUpdates.map((operation) => operation.filter.currentNodeId),
      ["start", "start", "end", "end"]
    );
    for (const operation of guardedUpdates) {
      assert.equal(operation.filter["workerLease.token"], "worker-token-1");
      assert.ok(operation.filter.$expr);
      assert.equal(operation.filter.$expr.$gt[0], "$workerLease.expiresAt");
      assert.equal(operation.filter.$expr.$gt[1], "$$NOW");
    }
    const stepCommits = guardedUpdates.filter(
      (operation) => !Array.isArray(operation.update)
    );
    assert.deepEqual(
      stepCommits.map((operation) => operation.filter.currentNodeId),
      ["start", "end"]
    );
    assert.deepEqual(
      stepCommits.map((operation) => operation.update.$set.currentNodeId),
      ["end", "end"]
    );
  });

  await test("Stale worker cannot commit after another worker takes over", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow, { takeOverBeforeCommit: true });
    const created = await start(harness);
    const result = await harness.service.executeExecution(String(created._id));
    assert.equal(result, null);
    assert.equal(harness.state.status, "running");
    assert.equal(harness.state.workerLease.token, "replacement-worker");
    assert.equal(harness.state.nodeLogs.length, 0);
  });

  await test("Expired worker cannot commit after lease expiry", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow, { expireBeforeCommit: true });
    const created = await start(harness);
    const result = await harness.service.executeExecution(String(created._id));
    assert.equal(result, null);
    assert.equal(harness.state.status, "running");
    assert.equal(harness.state.nodeLogs.length, 0);
  });

  await test("Concurrent execute calls allow only one lease holder", async () => {
    const workflow = createWorkflow(
      [startNode(), endNode("end")],
      [edge("start-end", "start", "end")]
    );
    const harness = createHarness(workflow);
    const created = await start(harness);
    const results = await Promise.all([
      harness.service.executeExecution(String(created._id)),
      harness.service.executeExecution(String(created._id))
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(harness.state.status, "completed");
    assert.equal(harness.state.nodeLogs.length, 2);
  });

  await test("Condition operators use strict compatible values", async () => {
    const cases = [
      [{ value: true }, { field: "value", operator: "equals", value: true }, true],
      [{ value: 3 }, { field: "value", operator: "notEquals", value: 4 }, true],
      [{ value: 3 }, { field: "value", operator: "greaterThan", value: 2 }, true],
      [{ value: 2 }, { field: "value", operator: "lessThan", value: 3 }, true],
      [{ value: "flow forge" }, { field: "value", operator: "contains", value: "forge" }, true],
      [{ value: ["a", 2, null] }, { field: "value", operator: "contains", value: 2 }, true],
      [{ value: "" }, { field: "value", operator: "isEmpty" }, true],
      [{ value: [] }, { field: "value", operator: "isEmpty" }, true],
      [{ value: {} }, { field: "value", operator: "isEmpty" }, true],
      [{ value: "x" }, { field: "value", operator: "isNotEmpty" }, true],
      [{}, { field: "missing.value", operator: "isEmpty" }, true]
    ];

    for (const [context, rule, expected] of cases) {
      assert.equal(
        evaluateCondition(context, { rules: [rule], match: "all" }),
        expected
      );
    }
    assert.equal(
      evaluateCondition(
        { first: true, second: false },
        {
          match: "any",
          rules: [
            { field: "first", operator: "equals", value: true },
            { field: "second", operator: "equals", value: true }
          ]
        }
      ),
      true
    );
  });

  await test("Condition evaluator rejects unsafe paths and implicit coercion", async () => {
    assert.throws(
      () =>
        evaluateCondition({}, {
          match: "all",
          rules: [{
            field: "data.__proto__.polluted",
            operator: "isEmpty"
          }]
        }),
      /invalid field path/
    );
    assert.throws(
      () =>
        evaluateCondition({ amount: 5 }, {
          match: "all",
          rules: [{
            field: "amount",
            operator: "equals",
            value: "5"
          }]
        }),
      /same primitive type/
    );
    assert.throws(
      () =>
        evaluateCondition({ amount: "5" }, {
          match: "all",
          rules: [{
            field: "amount",
            operator: "greaterThan",
            value: 4
          }]
        }),
      /finite numbers/
    );
    assert.throws(
      () =>
        evaluateCondition({ array: [] }, {
          match: "all",
          rules: [{
            field: "array.length",
            operator: "equals",
            value: 0
          }]
        }),
      /numeric index/
    );
  });

  await test("Condition evaluation checks incompatible rules in any mode", async () => {
    assert.throws(
      () =>
        evaluateCondition({ okay: true, amount: "5" }, {
          match: "any",
          rules: [
            { field: "okay", operator: "equals", value: true },
            { field: "amount", operator: "greaterThan", value: 4 }
          ]
        }),
      /finite numbers/
    );
  });

  console.log(`Test summary: ${passedCount} passed, ${failedCount} failed`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

run();
