const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Execution = require("./src/models/Execution");

const workflowId = new mongoose.Types.ObjectId();
const initiatorId = new mongoose.Types.ObjectId();
const approverId = new mongoose.Types.ObjectId();

let passedCount = 0;
let failedCount = 0;

const startNode = (id = "start") => ({
  id,
  type: "start",
  label: "Start",
  position: { x: 0, y: 0 },
  config: {}
});

const taskNode = (id = "task-1", overrides = {}) => ({
  id,
  type: "task",
  label: "Task",
  position: { x: 100, y: 0 },
  config: {
    assignee: overrides.assignee,
    action: overrides.action || "none",
    instructions: overrides.instructions || "",
    dueInHours: overrides.dueInHours
  }
});

const approvalNode = (id = "approval-1", approvers) => ({
  id,
  type: "approval",
  label: "Approval",
  position: { x: 200, y: 0 },
  config: {
    approvers,
    decision: "all"
  }
});

const conditionNode = (id = "condition-1", rules) => ({
  id,
  type: "condition",
  label: "Condition",
  position: { x: 300, y: 0 },
  config: {
    rules: rules === undefined
      ? [{
          field: "amount",
          operator: "greaterThan",
          value: 100
        }]
      : rules,
    match: "all"
  }
});

const endNode = (id = "end") => ({
  id,
  type: "end",
  label: "End",
  position: { x: 400, y: 0 },
  config: {
    result: "completed",
    message: ""
  }
});

const edge = (id, source, target, branch) => {
  const value = {
    id,
    source,
    target,
    label: ""
  };

  if (branch !== undefined) {
    value.branch = branch;
  }

  return value;
};

const snapshot = (overrides = {}) => ({
  name: "Published Workflow",
  version: 1,
  nodes: overrides.nodes || [
    startNode(),
    endNode()
  ],
  edges: overrides.edges || [
    edge("edge-start-end", "start", "end")
  ]
});

const execution = (overrides = {}) => {
  const base = {
    workflow: workflowId,
    workflowVersion: 1,
    workflowSnapshot: snapshot(),
    initiatedBy: initiatorId,
    status: "pending",
    progress: {
      completedNodes: 0,
      totalNodes: 0,
      percentage: 0
    },
    nodeLogs: [],
    input: {},
    context: {}
  };

  return new Execution({
    ...base,
    ...overrides
  });
};

function recordResult(name, passed, detail) {
  if (passed) {
    passedCount += 1;
    console.log(`PASS - ${name}`);
  } else {
    failedCount += 1;
    process.exitCode = 1;
    console.log(`FAIL - ${name}`);
    if (detail) {
      console.log(`  ${detail}`);
    }
  }
}

function createAndValidate(overrides = {}) {
  let document;

  try {
    document = execution(overrides);
  } catch (error) {
    return Promise.reject(error);
  }

  return document.validate();
}

async function expectPass(name, overrides = {}) {
  try {
    const document = execution(overrides);
    await document.validate();
    recordResult(name, true);
  } catch (error) {
    recordResult(name, false, error.message);
  }
}

async function expectReject(name, action, pattern) {
  try {
    await action();
    recordResult(name, false, "Document was unexpectedly accepted");
  } catch (error) {
    try {
      assert.match(error.message, pattern);
      recordResult(name, true);
    } catch (assertionError) {
      recordResult(
        name,
        false,
        `Unexpected error: ${error.message}`
      );
    }
  }
}

async function run() {
  await expectPass(
    "Valid pending execution with matching snapshot",
    {
      workflowVersion: 1,
      workflowSnapshot: snapshot({
        nodes: [startNode(), endNode()],
        edges: [edge("edge-start-end", "start", "end")]
      })
    }
  );

  await expectReject(
    "Missing workflow",
    () => createAndValidate({ workflow: undefined }),
    /Workflow is required/
  );

  await expectReject(
    "Missing initiator",
    () => createAndValidate({ initiatedBy: undefined }),
    /Initiator is required/
  );

  await expectReject(
    "Missing workflow snapshot",
    () => createAndValidate({ workflowSnapshot: undefined }),
    /Workflow snapshot is required/
  );

  await expectReject(
    "Invalid workflow version zero",
    () => createAndValidate({ workflowVersion: 0 }),
    /Workflow version must be at least 1/
  );

  await expectReject(
    "Invalid fractional workflow version",
    () => createAndValidate({ workflowVersion: 1.5 }),
    /Workflow version must be a positive integer/
  );

  await expectReject(
    "Snapshot/workflow version mismatch",
    () => createAndValidate({
      workflowVersion: 2,
      workflowSnapshot: snapshot({}),
      progress: {
        completedNodes: 0,
        totalNodes: 2,
        percentage: 0
      }
    }),
    /workflowSnapshot\.version must match workflowVersion/
  );

  await expectReject(
    "Pending execution with startedAt",
    () => createAndValidate({
      status: "pending",
      startedAt: new Date()
    }),
    /pending execution cannot have a start timestamp/
  );

  await expectReject(
    "Running execution missing startedAt",
    () => createAndValidate({
      status: "running",
      currentNodeId: "start"
    }),
    /Running and approval-waiting executions must have a start timestamp/
  );

  await expectReject(
    "Running execution missing currentNodeId",
    () => createAndValidate({
      status: "running",
      startedAt: new Date()
    }),
    /Running and approval-waiting executions must identify a current node/
  );

  await expectReject(
    "Waiting approval missing startedAt",
    () => createAndValidate({
      status: "waiting_for_approval",
      currentNodeId: "approval-1"
    }),
    /Running and approval-waiting executions must have a start timestamp/
  );

  await expectReject(
    "Waiting approval missing currentNodeId",
    () => createAndValidate({
      status: "waiting_for_approval",
      startedAt: new Date()
    }),
    /Running and approval-waiting executions must identify a current node/
  );

  for (const status of ["completed", "failed", "cancelled"]) {
    await expectReject(
      `${status} execution missing completedAt`,
      () => createAndValidate({
        status,
        startedAt: new Date(),
        currentNodeId: "end"
      }),
      /Terminal executions must have a completion timestamp/
    );
  }

  await expectPass(
    "Valid progress calculation",
    {
      status: "running",
      startedAt: new Date(),
      currentNodeId: "task-1",
      progress: {
        completedNodes: 2,
        totalNodes: 4,
        percentage: 50
      }
    }
  );

  try {
    const document = execution({
      workerLease: {
        token: "worker-lease-token",
        expiresAt: new Date(Date.now() + 30000)
      },
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [{
        nodeId: "approval-1",
        requiredApprovers: [approverId]
      }]
    });
    await document.validate();
    assert.equal(document.approvalStates[0].revision, 0);
    assert.equal(document.workerLease.token, "worker-lease-token");
    recordResult("Valid worker lease and approval revision defaults", true);
  } catch (error) {
    recordResult(
      "Valid worker lease and approval revision defaults",
      false,
      error.message
    );
  }

  await expectReject(
    "Worker lease requires token and expiry",
    () => createAndValidate({
      workerLease: {
        token: "worker-lease-token"
      }
    }),
    /Worker lease expiry is required|Worker lease requires both token and expiresAt/
  );

  await expectReject(
    "Approval revision must be a non-negative integer",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [{
        nodeId: "approval-1",
        requiredApprovers: [approverId],
        revision: 1.5
      }]
    }),
    /Approval revision must be a non-negative integer/
  );

  await expectPass(
    "Condition path permits object properties and canonical array indexes",
    {
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          conditionNode("condition-1", [{
            field: "items.0.price",
            operator: "greaterThan",
            value: 10
          }]),
          endNode()
        ]
      })
    }
  );

  for (const field of [
    "",
    "items[0].price",
    "items..price",
    "data.__proto__.enabled",
    "data.constructor.name",
    "items.01.price"
  ]) {
    await expectReject(
      `Unsafe Condition field path "${field}"`,
      () => createAndValidate({
        workflowSnapshot: snapshot({
          nodes: [
            startNode(),
            conditionNode("condition-1", [{
              field,
              operator: "equals",
              value: true
            }]),
            endNode()
          ]
        })
      }),
      /safe dot-separated path|Path `field` is required|field is required/
    );
  }

  await expectPass(
    "Valid zero-node progress",
    {
      progress: {
        completedNodes: 0,
        totalNodes: 0,
        percentage: 0
      }
    }
  );

  await expectReject(
    "Completed nodes exceed total nodes",
    () => createAndValidate({
      progress: {
        completedNodes: 5,
        totalNodes: 4,
        percentage: 125
      }
    }),
    /Completed node count cannot exceed total node count/
  );

  await expectReject(
    "Incorrect progress percentage",
    () => createAndValidate({
      progress: {
        completedNodes: 1,
        totalNodes: 3,
        percentage: 50
      }
    }),
    /Progress percentage must match/
  );

  await expectPass(
    "Valid snapshot for all five node types",
    {
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          taskNode("task-1", {
            assignee: approverId,
            action: "none",
            instructions: "Send the message",
            dueInHours: 24
          }),
          approvalNode("approval-1", [approverId]),
          conditionNode("condition-1"),
          endNode()
        ],
        edges: [
          edge("edge-start-task", "start", "task-1"),
          edge("edge-task-approval", "task-1", "approval-1"),
          edge("edge-approval-condition", "approval-1", "condition-1"),
          edge("edge-condition-true", "condition-1", "end", true),
          edge("edge-condition-false", "condition-1", "end", false)
        ]
      })
    }
  );

  await expectReject(
    "Invalid snapshot node type",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          {
            id: "invalid",
            type: "unknown",
            label: "Unknown",
            position: { x: 100, y: 0 },
            config: {}
          },
          endNode()
        ]
      })
    }),
    /StrictModeError|Cast to embedded failed/
  );

  await expectReject(
    "Malformed snapshot node missing position",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          {
            id: "task-1",
            type: "task",
            label: "Task",
            config: { action: "none" }
          },
          endNode()
        ]
      })
    }),
    /Path `position` is required|position/
  );

  await expectReject(
    "Approval node missing approvers",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", undefined),
          endNode()
        ]
      })
    }),
    /Approval node "approval-1" requires at least one approver/
  );

  await expectReject(
    "Approval node empty approvers",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", []),
          endNode()
        ]
      })
    }),
    /Approval node "approval-1" requires at least one approver/
  );

  await expectReject(
    "Approval node duplicate approvers",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId, approverId]),
          endNode()
        ]
      })
    }),
    /Approval approvers must be unique/
  );

  await expectReject(
    "Condition node missing rules",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          {
            id: "condition-1",
            type: "condition",
            label: "Condition",
            position: { x: 300, y: 0 },
            config: {}
          },
          endNode()
        ]
      })
    }),
    /Condition node "condition-1" requires at least one rule/
  );

  await expectReject(
    "Condition node zero rules",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          conditionNode("condition-1", []),
          endNode()
        ]
      })
    }),
    /Condition node "condition-1" requires at least one rule/
  );

  await expectReject(
    "Condition node more than ten rules",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          conditionNode(
            "condition-1",
            Array.from({ length: 11 }, (_, index) => ({
              field: `field${index}`,
              operator: "equals",
              value: index
            }))
          ),
          endNode()
        ]
      })
    }),
    /cannot contain more than 10 rules/
  );

  await expectReject(
    "Condition node object rule value",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          conditionNode("condition-1", [{
            field: "amount",
            operator: "equals",
            value: { nested: true }
          }]),
          endNode()
        ]
      })
    }),
    /Condition values must be primitive values/
  );

  await expectReject(
    "Invalid Task action",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          taskNode("task-1", { action: "execute_code" }),
          endNode()
        ]
      })
    }),
    /is not a valid enum value|action/
  );

  await expectReject(
    "Invalid Task dueInHours",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          taskNode("task-1", { dueInHours: 0 }),
          endNode()
        ]
      })
    }),
    /Due time must be at least 1 hour/
  );

  await expectReject(
    "Unknown Task configuration field",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          {
            id: "task-1",
            type: "task",
            label: "Task",
            position: { x: 100, y: 0 },
            config: {
              action: "none",
              executableCode: "return true"
            }
          },
          endNode()
        ]
      })
    }),
    /StrictModeError|executableCode/
  );

  await expectReject(
    "Invalid snapshot edge reference",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [startNode(), endNode()],
        edges: [
          edge("edge-invalid", "start", "missing-node")
        ]
      })
    }),
    /unknown target node|invalid edge reference/
  );

  await expectReject(
    "Malformed snapshot edge missing target",
    () => createAndValidate({
      workflowSnapshot: snapshot({
        nodes: [startNode(), endNode()],
        edges: [{
          id: "edge-1",
          source: "start",
          label: ""
        }]
      })
    }),
    /Path `target` is required|target/
  );

  await expectReject(
    "Malformed snapshot missing edges",
    () => createAndValidate({
      workflowSnapshot: {
        name: "Published Workflow",
        version: 1,
        nodes: [startNode(), endNode()]
      }
    }),
    /Path `edges` is required|edges/
  );

  await expectPass(
    "Same user allowed to respond to different approval nodes",
    {
      status: "waiting_for_approval",
      startedAt: new Date(),
      currentNodeId: "approval-1",
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          approvalNode("approval-2", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [
        {
          nodeId: "approval-1",
          requiredApprovers: [approverId],
          decisionMode: "all",
          responses: [{
            user: approverId,
            decision: "approve",
            respondedAt: new Date()
          }],
          resolution: "unresolved",
          resumeClaimed: false
        },
        {
          nodeId: "approval-2",
          requiredApprovers: [approverId],
          decisionMode: "all",
          responses: [{
            user: approverId,
            decision: "approve",
            respondedAt: new Date()
          }],
          resolution: "unresolved",
          resumeClaimed: false
        }
      ]
    }
  );

  await expectReject(
    "Duplicate response on one approval node",
    () => createAndValidate({
      status: "waiting_for_approval",
      startedAt: new Date(),
      currentNodeId: "approval-1",
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [{
        nodeId: "approval-1",
        requiredApprovers: [approverId],
        decisionMode: "all",
        responses: [
          {
            user: approverId,
            decision: "approve",
            respondedAt: new Date()
          },
          {
            user: approverId,
            decision: "reject",
            respondedAt: new Date()
          }
        ],
        resolution: "unresolved",
        resumeClaimed: false
      }]
    }),
    /may respond only once|Duplicate/i
  );

  await expectReject(
    "Non-approver response",
    () => createAndValidate({
      status: "waiting_for_approval",
      startedAt: new Date(),
      currentNodeId: "approval-1",
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [{
        nodeId: "approval-1",
        requiredApprovers: [approverId],
        decisionMode: "all",
        responses: [{
          user: initiatorId,
          decision: "approve",
          respondedAt: new Date()
        }],
        resolution: "unresolved",
        resumeClaimed: false
      }]
    }),
    /is not an approver/
  );

  await expectReject(
    "Resolved approval missing resolvedAt",
    () => createAndValidate({
      status: "running",
      startedAt: new Date(),
      currentNodeId: "end",
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [{
        nodeId: "approval-1",
        requiredApprovers: [approverId],
        decisionMode: "all",
        responses: [{
          user: approverId,
          decision: "approve",
          respondedAt: new Date()
        }],
        resolution: "approved",
        resolvedAt: undefined,
        resumeClaimed: true
      }]
    }),
    /Resolved approval node "approval-1" must have resolvedAt/
  );

  await expectReject(
    "resumeClaimed requires approved resolution",
    () => createAndValidate({
      status: "failed",
      startedAt: new Date(),
      completedAt: new Date(),
      currentNodeId: "approval-1",
      workflowSnapshot: snapshot({
        nodes: [
          startNode(),
          approvalNode("approval-1", [approverId]),
          endNode()
        ]
      }),
      approvalStates: [{
        nodeId: "approval-1",
        requiredApprovers: [approverId],
        decisionMode: "all",
        responses: [{
          user: approverId,
          decision: "reject",
          respondedAt: new Date()
        }],
        resolution: "rejected",
        resolvedAt: new Date(),
        resumeClaimed: true
      }]
    }),
    /Approval resume can be claimed only for approved/
  );

  await expectPass(
    "Valid node log entry",
    {
      nodeLogs: [{
        nodeId: "start",
        nodeType: "start",
        status: "completed",
        attempt: 1,
        input: { requestId: "request-1" },
        output: { ready: true },
        startedAt: new Date(),
        completedAt: new Date()
      }]
    }
  );

  await expectReject(
    "Invalid node log status",
    () => createAndValidate({
      nodeLogs: [{
        nodeId: "start",
        nodeType: "start",
        status: "unknown",
        attempt: 1
      }]
    }),
    /is not a valid enum value|status/
  );

  await expectReject(
    "Node log missing nodeId",
    () => createAndValidate({
      nodeLogs: [{
        nodeType: "start",
        status: "completed"
      }]
    }),
    /Node ID is required/
  );

  await expectReject(
    "Unexpected Execution field",
    () => {
      let document;

      try {
        document = new Execution({
          ...execution().toObject(),
          unexpectedField: "not allowed"
        });
      } catch (error) {
        return Promise.reject(error);
      }

      return document.validate();
    },
    /StrictModeError|unexpectedField/
  );

  await expectReject(
    "Unexpected snapshot field",
    () => {
      let document;

      try {
        document = new Execution({
          workflow: workflowId,
          workflowVersion: 1,
          workflowSnapshot: {
            ...snapshot(),
            unexpectedSnapshotField: true
          },
          initiatedBy: initiatorId,
          status: "pending"
        });
      } catch (error) {
        return Promise.reject(error);
      }

      return document.validate();
    },
    /StrictModeError|unexpectedSnapshotField/
  );

  await expectPass(
    "Execution timestamps and defaults",
    {}
  ).then(async () => {
    try {
      const document = execution({});
      assert.equal(document.status, "pending");
      assert.equal(document.startedAt, undefined);
      assert.equal(document.completedAt, undefined);
      assert.equal(document.progress.completedNodes, 0);
      assert.equal(document.progress.totalNodes, 0);
      assert.equal(document.progress.percentage, 0);
      assert.equal(document.nodeLogs.length, 0);
      assert.equal(document.createdAt, undefined);
      assert.equal(document.updatedAt, undefined);
      console.log("PASS - Execution timestamps and defaults - detailed assertions");
      passedCount += 1;
    } catch (error) {
      failedCount += 1;
      process.exitCode = 1;
      console.log("FAIL - Execution timestamps and defaults - detailed assertions");
      console.log(`  ${error.message}`);
    }
  });

  console.log(`Test summary: ${passedCount} passed, ${failedCount} failed`);

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

run();
