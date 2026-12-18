const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const Execution = require("../models/Execution");
const {
  validatePublishableWorkflow
} = require("./workflowGraphService");

const LEASE_SECONDS = 30;
const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_INPUT_DEPTH = 50;
const TERMINAL_NODE_STATUSES = new Set([
  "completed",
  "failed",
  "skipped",
  "cancelled"
]);
const FORBIDDEN_PATH_SEGMENTS = new Set([
  "__proto__",
  "prototype",
  "constructor"
]);
const PATH_SEGMENT = /^(?:[A-Za-z_$][A-Za-z0-9_$]*|0|[1-9][0-9]*)$/;

class WorkflowExecutionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WorkflowExecutionError";
    this.code = code;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object") {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneSafeJson(value, seen = new Set(), depth = 0) {
  if (depth > MAX_INPUT_DEPTH) {
    throw new WorkflowExecutionError(
      "INVALID_INPUT",
      "Execution input exceeds the maximum nesting depth."
    );
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new WorkflowExecutionError(
        "INVALID_INPUT",
        "Execution input must contain only finite numbers."
      );
    }
    return value;
  }

  if (typeof value !== "object") {
    throw new WorkflowExecutionError(
      "INVALID_INPUT",
      "Execution input must contain only JSON-compatible values."
    );
  }

  if (seen.has(value)) {
    throw new WorkflowExecutionError(
      "INVALID_INPUT",
      "Execution input cannot contain circular references."
    );
  }
  seen.add(value);

  let cloned;
  if (Array.isArray(value)) {
    cloned = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        throw new WorkflowExecutionError(
          "INVALID_INPUT",
          "Execution input arrays must not contain holes or accessors."
        );
      }
      cloned.push(cloneSafeJson(descriptor.value, seen, depth + 1));
    }

    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.some(
        (key) => key !== "length" && !(typeof key === "string" && /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < value.length)
      )
    ) {
      throw new WorkflowExecutionError(
        "INVALID_INPUT",
        "Execution input arrays cannot contain custom properties."
      );
    }
  } else {
    if (!isPlainObject(value)) {
      throw new WorkflowExecutionError(
        "INVALID_INPUT",
        "Execution input objects must be plain JSON objects."
      );
    }

    cloned = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || FORBIDDEN_PATH_SEGMENTS.has(key)) {
        throw new WorkflowExecutionError(
          "INVALID_INPUT",
          "Execution input contains an unsupported property name."
        );
      }

      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        throw new WorkflowExecutionError(
          "INVALID_INPUT",
          "Execution input objects must not contain accessors."
        );
      }

      cloned[key] = cloneSafeJson(descriptor.value, seen, depth + 1);
    }
  }

  seen.delete(value);
  return cloned;
}

function copySnapshotDocument(workflow) {
  const source =
    workflow && typeof workflow.toObject === "function"
      ? workflow.toObject({ depopulate: true, versionKey: false })
      : workflow;

  let serialized;
  try {
    serialized = JSON.stringify(source);
  } catch (error) {
    throw new WorkflowExecutionError(
      "INVALID_WORKFLOW",
      "Published workflow could not be safely snapshotted."
    );
  }

  if (!serialized) {
    throw new WorkflowExecutionError(
      "INVALID_WORKFLOW",
      "Published workflow could not be safely snapshotted."
    );
  }

  return JSON.parse(serialized);
}

function parseFieldPath(field) {
  if (typeof field !== "string" || field.length === 0 || field.length > 100) {
    throw new WorkflowExecutionError(
      "INVALID_CONDITION_PATH",
      "Condition contains an invalid field path."
    );
  }

  const segments = field.split(".");
  if (
    segments.some(
      (segment) =>
        !PATH_SEGMENT.test(segment) ||
        FORBIDDEN_PATH_SEGMENTS.has(segment)
    )
  ) {
    throw new WorkflowExecutionError(
      "INVALID_CONDITION_PATH",
      "Condition contains an invalid field path."
    );
  }

  return segments;
}

function readContextPath(context, field) {
  const segments = parseFieldPath(field);
  let current = context;

  for (const segment of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }

    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) {
        throw new WorkflowExecutionError(
          "INVALID_CONDITION_PATH",
          "Condition path must use a numeric index when traversing an array."
        );
      }

      const index = Number(segment);
      if (!Number.isSafeInteger(index) || index >= current.length) {
        return undefined;
      }

      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return undefined;
      }
      current = current[index];
      continue;
    }

    if (!isPlainObject(current)) {
      return undefined;
    }

    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }

    const descriptor = Object.getOwnPropertyDescriptor(current, segment);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new WorkflowExecutionError(
        "INVALID_CONTEXT",
        "Execution context contains an unsupported property."
      );
    }
    current = descriptor.value;
  }

  return current;
}

function isPrimitive(value) {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isEmptyValue(value) {
  if (value === undefined || value === null || value === "") {
    return true;
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return isPlainObject(value) && Reflect.ownKeys(value).length === 0;
}

function evaluateRule(context, rule) {
  const actual = readContextPath(context, rule.field);
  const expected = rule.value;

  switch (rule.operator) {
    case "equals":
    case "notEquals": {
      if (!isPrimitive(actual) || !isPrimitive(expected) || typeof actual !== typeof expected) {
        throw new WorkflowExecutionError(
          "INCOMPATIBLE_CONDITION_VALUES",
          "Condition equality requires values of the same primitive type."
        );
      }
      const equal = actual === expected;
      return rule.operator === "equals" ? equal : !equal;
    }
    case "greaterThan":
    case "lessThan": {
      if (
        typeof actual !== "number" ||
        !Number.isFinite(actual) ||
        typeof expected !== "number" ||
        !Number.isFinite(expected)
      ) {
        throw new WorkflowExecutionError(
          "INCOMPATIBLE_CONDITION_VALUES",
          "Condition ordering comparisons require finite numbers."
        );
      }
      return rule.operator === "greaterThan"
        ? actual > expected
        : actual < expected;
    }
    case "contains": {
      if (typeof actual === "string" && typeof expected === "string") {
        return actual.includes(expected);
      }
      if (
        Array.isArray(actual) &&
        isPrimitive(expected)
      ) {
        return actual.some((item) => isPrimitive(item) && item === expected);
      }
      throw new WorkflowExecutionError(
        "INCOMPATIBLE_CONDITION_VALUES",
        "Condition contains requires a string query for text or a primitive query for an array."
      );
    }
    case "isEmpty":
      return isEmptyValue(actual);
    case "isNotEmpty":
      return !isEmptyValue(actual);
    default:
      throw new WorkflowExecutionError(
        "INVALID_CONDITION_OPERATOR",
        "Condition contains an unsupported operator."
      );
  }
}

function evaluateCondition(context, config) {
  if (!config || !Array.isArray(config.rules) || config.rules.length === 0) {
    throw new WorkflowExecutionError(
      "INVALID_CONDITION",
      "Condition node has no valid rules."
    );
  }
  if (config.match !== "all" && config.match !== "any") {
    throw new WorkflowExecutionError(
      "INVALID_CONDITION",
      "Condition node has an unsupported match mode."
    );
  }

  const results = config.rules.map((rule) => evaluateRule(context, rule));
  return config.match === "all"
    ? results.every(Boolean)
    : results.some(Boolean);
}

function calculateProgress(nodeLogs, totalNodes) {
  const processedNodeIds = new Set();
  for (const log of nodeLogs) {
    if (TERMINAL_NODE_STATUSES.has(log.status)) {
      processedNodeIds.add(String(log.nodeId));
    }
  }

  const completedNodes = processedNodeIds.size;
  return {
    completedNodes,
    totalNodes,
    percentage:
      totalNodes === 0
        ? 0
        : Math.round((completedNodes / totalNodes) * 100)
  };
}

function updateNodeLog(nodeLogs, node, status, now, details = {}) {
  const log = nodeLogs.find((entry) => String(entry.nodeId) === String(node.id));
  if (log) {
    Object.assign(log, details, {
      nodeType: node.type,
      status,
      timestamp: now,
      ...(status === "running" && !log.startedAt ? { startedAt: now } : {}),
      ...(TERMINAL_NODE_STATUSES.has(status) ? { completedAt: now } : {})
    });
    return log;
  }

  const created = {
    nodeId: String(node.id),
    nodeType: node.type,
    status,
    attempt: 1,
    timestamp: now,
    ...(status === "running" ? { startedAt: now } : {}),
    ...(TERMINAL_NODE_STATUSES.has(status) ? { completedAt: now } : {}),
    ...details
  };
  nodeLogs.push(created);
  return created;
}

function reachableNodeIds(startId, outgoing) {
  const reachable = new Set();
  const stack = [String(startId)];

  while (stack.length > 0) {
    const current = stack.pop();
    if (reachable.has(current)) {
      continue;
    }
    reachable.add(current);
    for (const target of outgoing.get(current) || []) {
      if (!reachable.has(target)) {
        stack.push(target);
      }
    }
  }

  return reachable;
}

function findSkippedBranchNodes(edges, selectedTarget, unselectedTarget) {
  const outgoing = new Map();
  for (const edge of edges) {
    const source = String(edge.source);
    if (!outgoing.has(source)) {
      outgoing.set(source, []);
    }
    outgoing.get(source).push(String(edge.target));
  }

  const selectedReachable = reachableNodeIds(selectedTarget, outgoing);
  const unselectedReachable = reachableNodeIds(unselectedTarget, outgoing);
  return [...unselectedReachable].filter(
    (nodeId) => !selectedReachable.has(nodeId)
  );
}

function toPlainDocument(document) {
  return document && typeof document.toObject === "function"
    ? document.toObject({ depopulate: true })
    : document;
}

function createLeaseClaimFilter(executionId) {
  return {
    _id: executionId,
    status: { $in: ["pending", "running"] },
    $or: [
      { workerLease: { $exists: false } },
      {
        $expr: {
          $lte: ["$workerLease.expiresAt", "$$NOW"]
        }
      }
    ]
  };
}

function createLeaseGuard(executionId, leaseToken, currentNodeId) {
  return {
    _id: executionId,
    status: "running",
    currentNodeId,
    "workerLease.token": leaseToken,
    $expr: {
      $gt: ["$workerLease.expiresAt", "$$NOW"]
    }
  };
}

function createWorkflowExecutionService({
  WorkflowModel = Workflow,
  ExecutionModel = Execution,
  graphValidator = validatePublishableWorkflow,
  createToken = () => crypto.randomBytes(32).toString("hex"),
  now = () => new Date()
} = {}) {
  async function startExecution(workflowId, initiatedBy, input = {}) {
    if (
      !mongoose.isValidObjectId(workflowId) ||
      !mongoose.isValidObjectId(initiatedBy)
    ) {
      throw new WorkflowExecutionError(
        "INVALID_ID",
        "Workflow and initiator IDs must be valid ObjectIds."
      );
    }
    if (!isPlainObject(input)) {
      throw new WorkflowExecutionError(
        "INVALID_INPUT",
        "Execution input must be a JSON object."
      );
    }

    const workflow = await WorkflowModel.findOne({
      _id: workflowId,
      owner: initiatedBy,
      status: "published"
    });
    if (!workflow) {
      throw new WorkflowExecutionError(
        "PUBLISHED_WORKFLOW_NOT_FOUND",
        "A published workflow owned by the initiator was not found."
      );
    }

    await graphValidator(workflow);

    const source = copySnapshotDocument(workflow);
    const nodes = Array.isArray(source.nodes) ? source.nodes : [];
    const starts = nodes.filter((node) => node.type === "start");
    if (starts.length !== 1) {
      throw new WorkflowExecutionError(
        "INVALID_WORKFLOW",
        "Published workflow must contain exactly one Start node."
      );
    }

    const safeInput = cloneSafeJson(input);
    if (Buffer.byteLength(JSON.stringify(safeInput), "utf8") > MAX_INPUT_BYTES) {
      throw new WorkflowExecutionError(
        "INVALID_INPUT",
        "Execution input exceeds the maximum allowed size."
      );
    }

    const workflowSnapshot = {
      name: source.name,
      version: source.version,
      nodes: source.nodes,
      edges: source.edges
    };

    return ExecutionModel.create({
      workflow: workflow._id || workflowId,
      workflowVersion: source.version,
      workflowSnapshot,
      initiatedBy,
      status: "pending",
      currentNodeId: String(starts[0].id),
      progress: {
        completedNodes: 0,
        totalNodes: nodes.length,
        percentage: 0
      },
      approvalStates: [],
      nodeLogs: [],
      input: safeInput,
      context: cloneSafeJson(safeInput)
    });
  }

  async function acquireLease(executionId, leaseToken) {
    return ExecutionModel.findOneAndUpdate(
      createLeaseClaimFilter(executionId),
      [
        {
          $set: {
            workerLease: {
              token: leaseToken,
              expiresAt: {
                $dateAdd: {
                  startDate: "$$NOW",
                  unit: "second",
                  amount: LEASE_SECONDS
                }
              }
            },
            status: {
              $cond: [
                { $eq: ["$status", "pending"] },
                "running",
                "$status"
              ]
            },
            startedAt: {
              $cond: [
                { $eq: ["$status", "pending"] },
                "$$NOW",
                "$startedAt"
              ]
            }
          }
        }
      ],
      { new: true, updatePipeline: true }
    );
  }

  async function renewLease(executionId, leaseToken, currentNodeId) {
    return ExecutionModel.findOneAndUpdate(
      createLeaseGuard(executionId, leaseToken, currentNodeId),
      [
        {
          $set: {
            "workerLease.expiresAt": {
              $dateAdd: {
                startDate: "$$NOW",
                unit: "second",
                amount: LEASE_SECONDS
              }
            }
          }
        }
      ],
      { new: true, updatePipeline: true }
    );
  }

  async function commitStep(
    executionId,
    leaseToken,
    expectedNodeId,
    update,
    releaseLease = false
  ) {
    const unset = releaseLease ? { workerLease: 1 } : undefined;
    const updateDocument = {
      $set: update,
      ...(unset ? { $unset: unset } : {})
    };
    return ExecutionModel.findOneAndUpdate(
      createLeaseGuard(executionId, leaseToken, expectedNodeId),
      updateDocument,
      { new: true, runValidators: true }
    );
  }

  async function executeExecution(executionId) {
    if (!mongoose.isValidObjectId(executionId)) {
      throw new WorkflowExecutionError(
        "INVALID_ID",
        "Execution ID must be a valid ObjectId."
      );
    }

    const leaseToken = createToken();
    let current = await acquireLease(executionId, leaseToken);
    if (!current) {
      return null;
    }

    while (true) {
      const state = toPlainDocument(current);
      if (state.status !== "running") {
        return current;
      }

      const expectedNodeId = String(state.currentNodeId);
      const renewed = await renewLease(
        executionId,
        leaseToken,
        expectedNodeId
      );
      if (!renewed) {
        return null;
      }
      current = renewed;

      const executionState = toPlainDocument(current);
      const snapshot = executionState.workflowSnapshot;
      const nodes = Array.isArray(snapshot && snapshot.nodes)
        ? snapshot.nodes
        : [];
      const edges = Array.isArray(snapshot && snapshot.edges)
        ? snapshot.edges
        : [];
      const node = nodes.find(
        (candidate) => String(candidate.id) === expectedNodeId
      );
      const nodeLogs = (executionState.nodeLogs || []).map((log) => ({
        ...log
      }));
      const approvalStates = (executionState.approvalStates || []).map(
        (approval) => ({ ...approval })
      );
      const context = cloneSafeJson(executionState.context || {});
      const nowValue = now();

      if (!node) {
        const failed = await commitStep(
          executionId,
          leaseToken,
          expectedNodeId,
          {
            status: "failed",
            completedAt: nowValue,
            progress: calculateProgress(nodeLogs, nodes.length)
          },
          true
        );
        return failed;
      }

      let nextNodeId = expectedNodeId;
      let newStatus = "running";
      let releaseLease = false;
      let output;
      let errorDetails;
      let nodeStatus = "completed";
      let nextApprovalStates = approvalStates;
      let shouldFailExecution = false;

      try {
        if (node.type === "start") {
          nextNodeId = requireSingleNormalTarget(node, edges);
          output = { started: true };
        } else if (node.type === "task") {
          const config = node.config || {};
          const action = config.action || "none";
          if (action === "none") {
            output = { action: "none" };
          } else if (action === "assign") {
            if (!config.assignee) {
              throw new WorkflowExecutionError(
                "INVALID_TASK_CONFIG",
                "Assign task is missing a valid assignee."
              );
            }
            const assignments = isPlainObject(context.assignments)
              ? context.assignments
              : Object.create(null);
            assignments[String(node.id)] = String(config.assignee);
            context.assignments = assignments;
            output = { action: "assign", assignee: String(config.assignee) };
          } else if (action === "update_status") {
            if (
              typeof config.statusValue !== "string" ||
              config.statusValue.trim().length === 0
            ) {
              throw new WorkflowExecutionError(
                "INVALID_TASK_CONFIG",
                "Update-status task is missing a status value."
              );
            }
            context.status = config.statusValue.trim();
            output = { action: "update_status", status: context.status };
          } else {
            throw new WorkflowExecutionError(
              "UNSUPPORTED_TASK_ACTION",
              "Task contains an unsupported action."
            );
          }
          nextNodeId = requireSingleNormalTarget(node, edges);
        } else if (node.type === "condition") {
          const matched = evaluateCondition(context, node.config);
          const outgoing = edges.filter(
            (edge) => String(edge.source) === String(node.id)
          );
          const trueEdges = outgoing.filter((edge) => edge.branch === true);
          const falseEdges = outgoing.filter((edge) => edge.branch === false);
          if (
            outgoing.length !== 2 ||
            trueEdges.length !== 1 ||
            falseEdges.length !== 1
          ) {
            throw new WorkflowExecutionError(
              "INVALID_TRAVERSAL",
              "Condition node does not have one true and one false branch."
            );
          }
          const selected = matched ? trueEdges[0] : falseEdges[0];
          const unselected = matched ? falseEdges[0] : trueEdges[0];
          nextNodeId = String(selected.target);
          output = { matched, branch: matched ? true : false };

          const nodeById = new Map(
            nodes.map((entry) => [String(entry.id), entry])
          );
          for (const skippedId of findSkippedBranchNodes(
            edges,
            selected.target,
            unselected.target
          )) {
            const skippedNode = nodeById.get(skippedId);
            if (!skippedNode) {
              continue;
            }
            updateNodeLog(
              nodeLogs,
              skippedNode,
              "skipped",
              now(),
              { output: { reason: "condition_branch_not_selected" } }
            );
          }
        } else if (node.type === "approval") {
          const config = node.config || {};
          const approvalState = {
            nodeId: String(node.id),
            revision: 0,
            requiredApprovers: Array.isArray(config.approvers)
              ? config.approvers.map(String)
              : [],
            decisionMode: config.decision || "all",
            responses: [],
            resolution: "unresolved",
            resumeClaimed: false
          };
          if (
            approvalState.requiredApprovers.length === 0 ||
            !["all", "any"].includes(approvalState.decisionMode)
          ) {
            throw new WorkflowExecutionError(
              "INVALID_APPROVAL_CONFIG",
              "Approval node configuration is invalid."
            );
          }
          const existingIndex = nextApprovalStates.findIndex(
            (stateEntry) => String(stateEntry.nodeId) === String(node.id)
          );
          if (existingIndex >= 0) {
            nextApprovalStates[existingIndex] = approvalState;
          } else {
            nextApprovalStates.push(approvalState);
          }
          nodeStatus = "waiting_for_approval";
          newStatus = "waiting_for_approval";
          releaseLease = true;
          output = { requiredApprovers: approvalState.requiredApprovers.length };
        } else if (node.type === "end") {
          const result = (node.config && node.config.result) || "completed";
          if (!["completed", "success", "failure"].includes(result)) {
            throw new WorkflowExecutionError(
              "INVALID_END_CONFIG",
              "End node result is unsupported."
            );
          }
          output = {
            result,
            message: (node.config && node.config.message) || ""
          };
          if (result === "failure") {
            nodeStatus = "failed";
            newStatus = "failed";
            shouldFailExecution = true;
          } else {
            newStatus = "completed";
          }
          releaseLease = true;
        } else {
          throw new WorkflowExecutionError(
            "INVALID_TRAVERSAL",
            "Execution encountered an unsupported node type."
          );
        }
      } catch (error) {
        nodeStatus = "failed";
        newStatus = "failed";
        shouldFailExecution = true;
        releaseLease = true;
        errorDetails = {
          code:
            error instanceof WorkflowExecutionError
              ? error.code
              : "NODE_EXECUTION_FAILED",
          message:
            error instanceof WorkflowExecutionError
              ? error.message
              : "Workflow node could not be processed safely."
        };
      }

      updateNodeLog(nodeLogs, node, nodeStatus, nowValue, {
        startedAt: nowValue,
        output,
        ...(errorDetails ? { error: errorDetails } : {})
      });

      if (shouldFailExecution && newStatus === "failed") {
        nextNodeId = expectedNodeId;
      }

      const nextStateProgress = calculateProgress(
        nodeLogs,
        nodes.length
      );
      const update = {
        nodeLogs,
        approvalStates: nextApprovalStates,
        context,
        progress: nextStateProgress,
        currentNodeId: nextNodeId,
        status: newStatus,
        ...(newStatus === "completed" || newStatus === "failed"
          ? { completedAt: nowValue }
          : {})
      };

      const committed = await commitStep(
        executionId,
        leaseToken,
        expectedNodeId,
        update,
        releaseLease
      );
      if (!committed) {
        return null;
      }
      current = committed;

      if (newStatus !== "running") {
        return current;
      }
    }
  }

  return {
    startExecution,
    executeExecution
  };
}

function requireSingleNormalTarget(node, edges) {
  const outgoing = edges.filter(
    (edge) => String(edge.source) === String(node.id)
  );
  if (
    outgoing.length !== 1 ||
    outgoing[0].branch !== undefined ||
    !outgoing[0].target
  ) {
    throw new WorkflowExecutionError(
      "INVALID_TRAVERSAL",
      "Workflow node does not have exactly one normal outgoing edge."
    );
  }
  return String(outgoing[0].target);
}

const defaultService = createWorkflowExecutionService();

module.exports = {
  ...defaultService,
  createWorkflowExecutionService,
  calculateProgress,
  evaluateCondition,
  readContextPath,
  createLeaseClaimFilter,
  createLeaseGuard,
  LEASE_SECONDS
};
