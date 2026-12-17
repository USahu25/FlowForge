const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Workflow = require("./src/models/Workflow");
const {
  validatePublishableWorkflow
} = require("./src/services/workflowGraphService");

const owner = new mongoose.Types.ObjectId();
let passedCount = 0;
let failedCount = 0;

const createWorkflow = ({
  name = "Test Workflow",
  nodes,
  edges,
  status = "published"
}) =>
  new Workflow({
    name,
    owner,
    status,
    nodes,
    edges
  });

const startNode = (id = "start") => ({
  id,
  type: "start",
  label: "Start",
  position: { x: 0, y: 0 },
  config: {}
});

const endNode = (id = "end") => ({
  id,
  type: "end",
  label: "End",
  position: { x: 500, y: 0 },
  config: { result: "completed" }
});

const taskNode = (id) => ({
  id,
  type: "task",
  label: `Task ${id}`,
  position: { x: 200, y: 0 },
  config: {
    action: "none",
    instructions: ""
  }
});

const conditionNode = (id = "condition-1") => ({
  id,
  type: "condition",
  label: "Check value",
  position: { x: 100, y: 0 },
  config: {
    match: "all",
    rules: [
      {
        field: "amount",
        operator: "greaterThan",
        value: 100
      }
    ]
  }
});

const approvalNode = (id = "approval-1", approvers) => ({
  id,
  type: "approval",
  label: "Manager Approval",
  position: { x: 100, y: 0 },
  config: {
    approvers,
    decision: "all"
  }
});

const edge = (id, source, target, branch) => {
  const result = {
    id,
    source,
    target,
    label: ""
  };

  if (branch !== undefined) {
    result.branch = branch;
  }

  return result;
};

function recordResult(testName, passed, detail) {
  if (passed) {
    passedCount += 1;
    console.log(`PASS - ${testName}`);
  } else {
    failedCount += 1;
    process.exitCode = 1;
    console.log(`FAIL - ${testName}`);

    if (detail) {
      console.log(`  ${detail}`);
    }
  }
}

async function expectPass(testName, workflow) {
  try {
    const result = await validatePublishableWorkflow(workflow);
    assert.equal(result.valid, true);
    recordResult(testName, true);
  } catch (error) {
    recordResult(testName, false, error.message);
  }
}

async function expectRejection(testName, workflow, messagePattern) {
  try {
    await validatePublishableWorkflow(workflow);

    recordResult(
      testName,
      false,
      "Workflow was unexpectedly accepted"
    );
  } catch (error) {
    try {
      assert.match(error.message, messagePattern);
      recordResult(testName, true);
    } catch (assertionError) {
      recordResult(
        testName,
        false,
        `Unexpected error: ${error.message}`
      );
    }
  }
}

async function run() {
  await expectPass(
    "Valid Start -> End graph",
    createWorkflow({
      nodes: [startNode(), endNode()],
      edges: [edge("edge-start-end", "start", "end")]
    })
  );

  await expectRejection(
    "Missing Start node",
    createWorkflow({
      nodes: [endNode()],
      edges: []
    }),
    /exactly one Start node/i
  );

  await expectRejection(
    "Duplicate Start nodes",
    createWorkflow({
      nodes: [
        startNode("start-1"),
        startNode("start-2"),
        endNode()
      ],
      edges: [
        edge("edge-start1-end", "start-1", "end")
      ]
    }),
    /exactly one Start node/i
  );

  await expectRejection(
    "Missing End node",
    createWorkflow({
      nodes: [startNode(), taskNode("task-1")],
      edges: [
        edge("edge-start-task", "start", "task-1")
      ]
    }),
    /at least one End node/i
  );

  await expectRejection(
    "Duplicate node IDs",
    createWorkflow({
      nodes: [
        startNode(),
        endNode("duplicate"),
        endNode("duplicate")
      ],
      edges: [
        edge("edge-start-end", "start", "duplicate")
      ]
    }),
    /Node IDs must be unique/i
  );

  await expectRejection(
    "Duplicate edge IDs",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("duplicate-edge", "start", "task-1"),
        edge("duplicate-edge", "task-1", "end")
      ]
    }),
    /Edge IDs must be unique/i
  );

  await expectRejection(
    "Invalid edge references",
    createWorkflow({
      nodes: [startNode(), endNode()],
      edges: [
        edge("edge-start-missing", "start", "missing-node")
      ]
    }),
    /unknown target node/i
  );

  await expectRejection(
    "Start node with zero outgoing edges",
    createWorkflow({
      nodes: [startNode(), endNode()],
      edges: []
    }),
    /at least one End node|Start node "start" must have exactly one outgoing edge/i
  );

  await expectRejection(
    "Start node with multiple outgoing edges",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-task", "start", "task-1"),
        edge("edge-start-end", "start", "end")
      ]
    }),
    /Start node "start" must have exactly one outgoing edge/i
  );

  await expectRejection(
    "Unreachable node",
    createWorkflow({
      nodes: [
        startNode(),
        endNode(),
        taskNode("isolated-task")
      ],
      edges: [
        edge("edge-start-end", "start", "end"),
        edge("edge-isolated-end", "isolated-task", "end")
      ]
    }),
    /unreachable from the Start node/i
  );

  await expectRejection(
    "Disconnected path cannot reach End",
    createWorkflow({
      nodes: [
        startNode(),
        conditionNode("condition-1"),
        taskNode("task-1"),
        taskNode("task-2"),
        endNode()
      ],
      edges: [
        edge("edge-start-condition", "start", "condition-1"),
        edge("edge-condition-task1", "condition-1", "task-1", true),
        edge("edge-condition-end", "condition-1", "end", false),
        edge("edge-task1-task2", "task-1", "task-2"),
        edge("edge-task2-task1", "task-2", "task-1")
      ]
    }),
    /cannot reach an End node/i
  );

  await expectRejection(
    "Cycle rejected",
    createWorkflow({
      nodes: [
        startNode(),
        conditionNode("condition-1"),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-condition", "start", "condition-1"),
        edge("edge-condition-task", "condition-1", "task-1", true),
        edge("edge-condition-end", "condition-1", "end", false),
        edge("edge-task-condition", "task-1", "condition-1")
      ]
    }),
    /workflow contains a cycle/i
  );

  await expectRejection(
    "Edge targeting Start",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-task", "start", "task-1"),
        edge("edge-task-start", "task-1", "start"),
        edge("edge-task-end", "task-1", "end")
      ]
    }),
    /cannot target a Start node/i
  );

  await expectRejection(
    "Edge originating from End",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-task", "start", "task-1"),
        edge("edge-task-end", "task-1", "end"),
        edge("edge-end-task", "end", "task-1")
      ]
    }),
    /cannot originate from an End node/i
  );

  await expectRejection(
    "Task with zero outgoing edges",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-task", "start", "task-1")
      ]
    }),
    /Task node "task-1" must have exactly one outgoing edge/i
  );

  await expectRejection(
    "Task with multiple outgoing edges",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode("end-1"),
        endNode("end-2")
      ],
      edges: [
        edge("edge-start-task", "start", "task-1"),
        edge("edge-task-end1", "task-1", "end-1"),
        edge("edge-task-end2", "task-1", "end-2")
      ]
    }),
    /Task node "task-1" must have exactly one outgoing edge/i
  );

  await expectRejection(
    "Task with branch edge",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-task", "start", "task-1"),
        edge("edge-task-end", "task-1", "end", true)
      ]
    }),
    /Only Condition node edges|normal edge without a branch value/i
  );

  await expectPass(
    "Valid Task with one normal outgoing edge",
    createWorkflow({
      nodes: [
        startNode(),
        taskNode("task-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-task", "start", "task-1"),
        edge("edge-task-end", "task-1", "end")
      ]
    })
  );

  await expectRejection(
    "Approval with zero outgoing edges",
    createWorkflow({
      nodes: [
        startNode(),
        approvalNode("approval-1", [owner]),
        endNode()
      ],
      edges: [
        edge("edge-start-approval", "start", "approval-1")
      ]
    }),
    /Approval node "approval-1" must have exactly one outgoing edge/i
  );

  await expectRejection(
    "Approval with multiple outgoing edges",
    createWorkflow({
      nodes: [
        startNode(),
        approvalNode("approval-1", [owner]),
        endNode("end-1"),
        endNode("end-2")
      ],
      edges: [
        edge("edge-start-approval", "start", "approval-1"),
        edge("edge-approval-end1", "approval-1", "end-1"),
        edge("edge-approval-end2", "approval-1", "end-2")
      ]
    }),
    /Approval node "approval-1" must have exactly one outgoing edge/i
  );

  await expectRejection(
    "Approval with branch edge",
    createWorkflow({
      nodes: [
        startNode(),
        approvalNode("approval-1", [owner]),
        endNode()
      ],
      edges: [
        edge("edge-start-approval", "start", "approval-1"),
        edge("edge-approval-end", "approval-1", "end", false)
      ]
    }),
    /Only Condition node edges|normal edge without a branch value/i
  );

  await expectPass(
    "Valid Approval with one normal outgoing edge",
    createWorkflow({
      nodes: [
        startNode(),
        approvalNode("approval-1", [owner]),
        endNode()
      ],
      edges: [
        edge("edge-start-approval", "start", "approval-1"),
        edge("edge-approval-end", "approval-1", "end")
      ]
    })
  );

  await expectRejection(
    "Invalid Condition missing false branch",
    createWorkflow({
      nodes: [
        startNode(),
        conditionNode(),
        endNode()
      ],
      edges: [
        edge("edge-start-condition", "start", "condition-1"),
        edge("edge-condition-true", "condition-1", "end", true)
      ]
    }),
    /explicit true and false branches|exactly two outgoing/i
  );

  await expectRejection(
    "Condition with duplicate true branches",
    createWorkflow({
      nodes: [
        startNode(),
        conditionNode(),
        endNode()
      ],
      edges: [
        edge("edge-start-condition", "start", "condition-1"),
        edge("edge-condition-true-1", "condition-1", "end", true),
        edge("edge-condition-true-2", "condition-1", "end", true)
      ]
    }),
    /exactly two outgoing|explicit true and false branches/i
  );

  await expectPass(
    "Valid Condition with true and false branches",
    createWorkflow({
      nodes: [
        startNode(),
        conditionNode(),
        taskNode("true-task"),
        taskNode("false-task"),
        endNode()
      ],
      edges: [
        edge("edge-start-condition", "start", "condition-1"),
        edge("edge-condition-true", "condition-1", "true-task", true),
        edge("edge-condition-false", "condition-1", "false-task", false),
        edge("edge-true-task-end", "true-task", "end"),
        edge("edge-false-task-end", "false-task", "end")
      ]
    })
  );

  await expectRejection(
    "Missing Approval approvers",
    createWorkflow({
      nodes: [
        startNode(),
        approvalNode("approval-1"),
        endNode()
      ],
      edges: [
        edge("edge-start-approval", "start", "approval-1"),
        edge("edge-approval-end", "approval-1", "end")
      ]
    }),
    /at least one approver/i
  );

  console.log(
    `Test summary: ${passedCount} passed, ${failedCount} failed`
  );

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

run();
