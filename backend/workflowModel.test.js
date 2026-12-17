const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Workflow = require("./src/models/Workflow");

const owner = new mongoose.Types.ObjectId();
let passedCount = 0;
let failedCount = 0;

const createWorkflow = (field) =>
  new Workflow({
    name: "Condition Path Test",
    owner,
    status: "draft",
    nodes: [
      {
        id: "condition-1",
        type: "condition",
        label: "Check input",
        position: { x: 0, y: 0 },
        config: {
          match: "all",
          rules: [
            {
              field,
              operator: "equals",
              value: true
            }
          ]
        }
      }
    ],
    edges: []
  });

function recordResult(name, passed, detail) {
  if (passed) {
    passedCount += 1;
    console.log(`PASS - ${name}`);
    return;
  }

  failedCount += 1;
  process.exitCode = 1;
  console.log(`FAIL - ${name}`);
  if (detail) {
    console.log(`  ${detail}`);
  }
}

async function expectPass(name, field) {
  try {
    await createWorkflow(field).validate();
    recordResult(name, true);
  } catch (error) {
    recordResult(name, false, error.message);
  }
}

async function expectReject(name, field, pattern) {
  try {
    await createWorkflow(field).validate();
    recordResult(name, false, "Workflow was unexpectedly accepted");
  } catch (error) {
    try {
      assert.match(error.message, pattern);
      recordResult(name, true);
    } catch (assertionError) {
      recordResult(name, false, `Unexpected error: ${error.message}`);
    }
  }
}

async function run() {
  await expectPass(
    "Condition path permits object properties and canonical array indexes",
    "items.0.price"
  );
  await expectPass(
    "Condition path permits a single object property",
    "orderStatus"
  );

  for (const field of [
    "",
    "items[0].price",
    "items..price",
    "data.__proto__.enabled",
    "data.prototype.value",
    "data.constructor.name",
    "items.01.price"
  ]) {
    await expectReject(
      `Invalid Condition path "${field}"`,
      field,
      /safe dot-separated path|Path `field` is required|field is required/
    );
  }

  console.log(`Test summary: ${passedCount} passed, ${failedCount} failed`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

run();
