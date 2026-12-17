const mongoose = require("mongoose");

function isValidConditionPath(field) {
  if (typeof field !== "string" || field.length === 0) {
    return false;
  }

  const forbiddenSegments = new Set([
    "__proto__",
    "prototype",
    "constructor"
  ]);
  const segments = field.split(".");

  return segments.every((segment) => {
    if (
      forbiddenSegments.has(segment) ||
      !/^(?:[A-Za-z_$][A-Za-z0-9_$]*|0|[1-9][0-9]*)$/.test(segment)
    ) {
      return false;
    }

    return true;
  });
}

const executionErrorSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      trim: true,
      maxlength: [100, "Error code cannot exceed 100 characters"],
      default: ""
    },
    message: {
      type: String,
      required: [true, "Error message is required"],
      trim: true,
      maxlength: [1000, "Error message cannot exceed 1000 characters"]
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined
    }
  },
  { _id: false, strict: "throw" }
);

const nodeExecutionLogSchema = new mongoose.Schema(
  {
    nodeId: {
      type: String,
      required: [true, "Node ID is required"],
      trim: true,
      maxlength: [100, "Node ID cannot exceed 100 characters"]
    },
    nodeType: {
      type: String,
      enum: ["start", "task", "approval", "condition", "end"],
      required: [true, "Node type is required"]
    },
    status: {
      type: String,
      enum: [
        "pending",
        "running",
        "waiting_for_approval",
        "completed",
        "failed",
        "skipped",
        "cancelled"
      ],
      required: [true, "Node execution status is required"]
    },
    attempt: {
      type: Number,
      default: 1,
      min: [1, "Attempt must be at least 1"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Attempt must be a positive integer"
      }
    },
    input: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined
    },
    output: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined
    },
    error: {
      type: executionErrorSchema,
      default: undefined
    },
    timestamp: {
      type: Date,
      required: [true, "Log timestamp is required"],
      default: Date.now
    },
    startedAt: {
      type: Date,
      default: undefined
    },
    completedAt: {
      type: Date,
      default: undefined
    }
  },
  { _id: false, strict: "throw" }
);

const progressSchema = new mongoose.Schema(
  {
    completedNodes: {
      type: Number,
      default: 0,
      min: [0, "Completed node count cannot be negative"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Completed node count must be an integer"
      }
    },
    totalNodes: {
      type: Number,
      default: 0,
      min: [0, "Total node count cannot be negative"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Total node count must be an integer"
      }
    },
    percentage: {
      type: Number,
      default: 0,
      min: [0, "Progress cannot be negative"],
      max: [100, "Progress cannot exceed 100"]
    }
  },
  { _id: false, strict: "throw" }
);

const approvalResponseSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Approval response user is required"]
    },
    decision: {
      type: String,
      enum: ["approve", "reject"],
      required: [true, "Approval response decision is required"]
    },
    respondedAt: {
      type: Date,
      required: [true, "Approval response timestamp is required"]
    }
  },
  { _id: false, strict: "throw" }
);

const approvalStateSchema = new mongoose.Schema(
  {
    nodeId: {
      type: String,
      required: [true, "Approval node ID is required"],
      trim: true,
      maxlength: [100, "Approval node ID cannot exceed 100 characters"]
    },
    revision: {
      type: Number,
      default: 0,
      min: [0, "Approval revision cannot be negative"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Approval revision must be a non-negative integer"
      }
    },
    requiredApprovers: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true
        }
      ],
      required: [true, "Required approvers are required"],
      validate: [
        {
          validator(approvers) {
            return approvers.length >= 1;
          },
          message: "Approval state requires at least one approver"
        },
        {
          validator(approvers) {
            const uniqueApprovers = new Set(
              approvers.map((id) => id.toString())
            );

            return uniqueApprovers.size === approvers.length;
          },
          message: "Required approvers must be unique"
        }
      ]
    },
    decisionMode: {
      type: String,
      enum: ["all", "any"],
      required: [true, "Approval decision mode is required"],
      default: "all"
    },
    responses: {
      type: [approvalResponseSchema],
      default: []
    },
    resolution: {
      type: String,
      enum: ["unresolved", "approved", "rejected"],
      default: "unresolved"
    },
    resolvedAt: {
      type: Date,
      default: undefined
    },
    resumeClaimed: {
      type: Boolean,
      default: false
    }
  },
  { _id: false, strict: "throw" }
);

const snapshotPointSchema = new mongoose.Schema(
  {
    x: { type: Number, required: true },
    y: { type: Number, required: true }
  },
  { _id: false, strict: "throw" }
);

const snapshotTaskConfigSchema = new mongoose.Schema(
  {
    assignee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: undefined
    },
    action: {
      type: String,
      enum: ["none", "assign", "update_status"],
      default: "none"
    },
    statusValue: {
      type: String,
      trim: true,
      maxlength: [100, "Status value cannot exceed 100 characters"],
      default: undefined
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: [500, "Instructions cannot exceed 500 characters"],
      default: ""
    },
    dueInHours: {
      type: Number,
      min: [1, "Due time must be at least 1 hour"],
      max: [8760, "Due time cannot exceed 8760 hours"],
      default: undefined
    }
  },
  { _id: false, strict: "throw" }
);

snapshotTaskConfigSchema.pre("validate", function () {
  if (this.action === "assign" && !this.assignee) {
    this.invalidate(
      "assignee",
      "Assign action requires a valid assignee"
    );
  }

  if (
    this.action === "update_status" &&
    (!this.statusValue || this.statusValue.trim().length === 0)
  ) {
    this.invalidate(
      "statusValue",
      "Update status action requires a non-empty statusValue"
    );
  }
});

const snapshotApprovalConfigSchema = new mongoose.Schema(
  {
    approvers: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true
        }
      ],
      default: undefined,
      validate: [
        {
          validator(approvers) {
            return !approvers || approvers.length >= 1;
          },
          message: "Approval nodes require at least one approver"
        },
        {
          validator(approvers) {
            if (!approvers) {
              return true;
            }

            const uniqueApprovers = new Set(
              approvers.map((id) => id.toString())
            );

            return uniqueApprovers.size === approvers.length;
          },
          message: "Approval approvers must be unique"
        }
      ]
    },
    decision: {
      type: String,
      enum: ["all", "any"],
      default: "all"
    }
  },
  { _id: false, strict: "throw" }
);

const snapshotConditionRuleSchema = new mongoose.Schema(
  {
    field: {
      type: String,
      required: true,
      trim: true,
      maxlength: [100, "Condition field cannot exceed 100 characters"],
      validate: {
        validator: isValidConditionPath,
        message:
          "Condition field must be a safe dot-separated path with identifier or numeric array-index segments"
      }
    },
    operator: {
      type: String,
      enum: [
        "equals",
        "notEquals",
        "greaterThan",
        "lessThan",
        "contains",
        "isEmpty",
        "isNotEmpty"
      ],
      required: true
    },
    value: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
      validate: {
        validator(value) {
          if (value === undefined || value === null) {
            return true;
          }

          return (
            typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "boolean"
          );
        },
        message: "Condition values must be primitive values"
      }
    }
  },
  { _id: false, strict: "throw" }
);

const snapshotConditionConfigSchema = new mongoose.Schema(
  {
    rules: {
      type: [snapshotConditionRuleSchema],
      default: undefined,
      validate: [
        {
          validator(rules) {
            return !rules || rules.length >= 1;
          },
          message: "Condition nodes require at least one rule"
        },
        {
          validator(rules) {
            return !rules || rules.length <= 10;
          },
          message: "Condition nodes cannot contain more than 10 rules"
        }
      ]
    },
    match: {
      type: String,
      enum: ["all", "any"],
      default: "all"
    }
  },
  { _id: false, strict: "throw" }
);

const snapshotEndConfigSchema = new mongoose.Schema(
  {
    result: {
      type: String,
      enum: ["completed", "success", "failure"],
      default: "completed"
    },
    message: {
      type: String,
      trim: true,
      maxlength: [500, "End message cannot exceed 500 characters"],
      default: ""
    }
  },
  { _id: false, strict: "throw" }
);

const workerLeaseSchema = new mongoose.Schema(
  {
    token: {
      type: String,
      required: [true, "Worker lease token is required"],
      trim: true
    },
    expiresAt: {
      type: Date,
      required: [true, "Worker lease expiry is required"]
    }
  },
  { _id: false, strict: "throw" }
);

const snapshotNodeSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: [true, "Node ID is required"],
      trim: true,
      maxlength: [100, "Node ID cannot exceed 100 characters"]
    },
    type: {
      type: String,
      enum: ["start", "task", "approval", "condition", "end"],
      required: [true, "Node type is required"]
    },
    label: {
      type: String,
      required: [true, "Node label is required"],
      trim: true,
      maxlength: [100, "Node label cannot exceed 100 characters"]
    },
    position: {
      type: snapshotPointSchema,
      required: true
    }
  },
  {
    discriminatorKey: "type",
    _id: false,
    strict: "throw"
  }
);

const snapshotEdgeSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: [true, "Edge ID is required"],
      trim: true,
      maxlength: [100, "Edge ID cannot exceed 100 characters"]
    },
    source: {
      type: String,
      required: [true, "Edge source is required"],
      trim: true,
      maxlength: [100, "Edge source cannot exceed 100 characters"]
    },
    target: {
      type: String,
      required: [true, "Edge target is required"],
      trim: true,
      maxlength: [100, "Edge target cannot exceed 100 characters"]
    },
    label: {
      type: String,
      trim: true,
      maxlength: [100, "Edge label cannot exceed 100 characters"],
      default: ""
    },
    branch: {
      type: Boolean,
      enum: [true, false],
      default: undefined
    }
  },
  { _id: false, strict: "throw" }
);

const workflowSnapshotSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Snapshot workflow name is required"],
      trim: true,
      minlength: [2, "Snapshot workflow name must be at least 2 characters"],
      maxlength: [100, "Snapshot workflow name cannot exceed 100 characters"]
    },
    version: {
      type: Number,
      required: [true, "Snapshot workflow version is required"],
      min: [1, "Snapshot workflow version must be at least 1"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Snapshot workflow version must be a positive integer"
      }
    },
    nodes: {
      type: [snapshotNodeSchema],
      required: true,
      validate: [
        {
          validator(nodes) {
            return nodes.length <= 500;
          },
          message: "A workflow snapshot cannot contain more than 500 nodes"
        }
      ]
    },
    edges: {
      type: [snapshotEdgeSchema],
      required: true,
      default: undefined,
      validate: [
        {
          validator(edges) {
            return edges.length <= 1000;
          },
          message: "A workflow snapshot cannot contain more than 1000 edges"
        }
      ]
    }
  },
  { _id: false, strict: "throw" }
);

workflowSnapshotSchema.path("nodes").discriminator(
  "start",
  new mongoose.Schema(
    {
      config: {
        type: new mongoose.Schema({}, { _id: false, strict: "throw" }),
        default: {}
      }
    },
    { _id: false, strict: "throw" }
  )
);

workflowSnapshotSchema.path("nodes").discriminator(
  "task",
  new mongoose.Schema(
    { config: { type: snapshotTaskConfigSchema, default: {} } },
    { _id: false, strict: "throw" }
  )
);

workflowSnapshotSchema.path("nodes").discriminator(
  "approval",
  new mongoose.Schema(
    { config: { type: snapshotApprovalConfigSchema, default: undefined } },
    { _id: false, strict: "throw" }
  )
);

workflowSnapshotSchema.path("nodes").discriminator(
  "condition",
  new mongoose.Schema(
    { config: { type: snapshotConditionConfigSchema, default: undefined } },
    { _id: false, strict: "throw" }
  )
);

workflowSnapshotSchema.path("nodes").discriminator(
  "end",
  new mongoose.Schema(
    { config: { type: snapshotEndConfigSchema, default: {} } },
    { _id: false, strict: "throw" }
  )
);

workflowSnapshotSchema.pre("validate", function () {
  const nodes = this.nodes || [];
  const edges = this.edges;

  if (!Array.isArray(edges)) {
    this.invalidate("edges", "Workflow snapshot edges are required");
  } else {
    const nodeIds = nodes.map((node) => node.id);
    const uniqueNodeIds = new Set(nodeIds);

    if (uniqueNodeIds.size !== nodeIds.length) {
      this.invalidate("nodes", "Node IDs must be unique");
    }

    const edgeIds = edges.map((edgeSnapshot) => edgeSnapshot.id);
    const uniqueEdgeIds = new Set(edgeIds);

    if (uniqueEdgeIds.size !== edgeIds.length) {
      this.invalidate("edges", "Edge IDs must be unique");
    }

    for (const edgeSnapshot of edges) {
      if (!uniqueNodeIds.has(edgeSnapshot.source)) {
        this.invalidate(
          "edges",
          `Edge "${edgeSnapshot.id}" has unknown source node "${edgeSnapshot.source}"`
        );
      }

      if (!uniqueNodeIds.has(edgeSnapshot.target)) {
        this.invalidate(
          "edges",
          `Edge "${edgeSnapshot.id}" has unknown target node "${edgeSnapshot.target}"`
        );
      }

      if (edgeSnapshot.source === edgeSnapshot.target) {
        this.invalidate(
          "edges",
          `Edge "${edgeSnapshot.id}" cannot connect a node to itself`
        );
      }
    }

    for (const node of nodes) {
      if (node.type !== "condition") {
        const hasBranch = edges.some(
          (edgeSnapshot) =>
            edgeSnapshot.source === node.id &&
            edgeSnapshot.branch !== undefined
        );

        if (hasBranch) {
          this.invalidate(
            "edges",
            "Only Condition node edges may have a true or false branch"
          );
        }
      }
    }
  }

  for (const node of this.nodes || []) {
    if (node.type === "approval") {
      if (
        !node.config ||
        !node.config.approvers ||
        node.config.approvers.length < 1
      ) {
        this.invalidate(
          "nodes",
          `Approval node "${node.id}" requires at least one approver`
        );
      }
    }

    if (node.type === "condition") {
      if (!node.config || !Array.isArray(node.config.rules)) {
        this.invalidate(
          "nodes",
          `Condition node "${node.id}" requires at least one rule`
        );
      } else if (node.config.rules.length < 1) {
        this.invalidate(
          "nodes",
          `Condition node "${node.id}" requires at least one rule`
        );
      } else if (node.config.rules.length > 10) {
        this.invalidate(
          "nodes",
          `Condition node "${node.id}" cannot contain more than 10 rules`
        );
      }
    }
  }
});

const executionSchema = new mongoose.Schema(
  {
    workflow: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Workflow",
      required: [true, "Workflow is required"]
    },
    workflowVersion: {
      type: Number,
      required: [true, "Workflow version is required"],
      min: [1, "Workflow version must be at least 1"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Workflow version must be a positive integer"
      }
    },
    workflowSnapshot: {
      type: workflowSnapshotSchema,
      required: [true, "Workflow snapshot is required"]
    },
    initiatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Initiator is required"]
    },
    workerLease: {
      type: workerLeaseSchema,
      default: undefined
    },
    status: {
      type: String,
      enum: [
        "pending",
        "running",
        "waiting_for_approval",
        "completed",
        "failed",
        "cancelled"
      ],
      default: "pending"
    },
    currentNodeId: {
      type: String,
      trim: true,
      maxlength: [100, "Current node ID cannot exceed 100 characters"],
      default: undefined
    },
    progress: {
      type: progressSchema,
      default: () => ({
        completedNodes: 0,
        totalNodes: 0,
        percentage: 0
      })
    },
    approvalStates: {
      type: [approvalStateSchema],
      default: []
    },
    nodeLogs: {
      type: [nodeExecutionLogSchema],
      default: [],
      validate: [
        {
          validator(logs) {
            return logs.length <= 500;
          },
          message: "An execution cannot contain more than 500 node logs"
        }
      ]
    },
    input: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({})
    },
    context: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({})
    },
    startedAt: {
      type: Date,
      default: undefined
    },
    completedAt: {
      type: Date,
      default: undefined
    }
  },
  {
    timestamps: true,
    strict: "throw"
  }
);

executionSchema.pre("validate", function () {
  const terminalStatuses = new Set([
    "completed",
    "failed",
    "cancelled"
  ]);

  const snapshotNodes =
    this.workflowSnapshot && Array.isArray(this.workflowSnapshot.nodes)
      ? this.workflowSnapshot.nodes
      : [];

  const snapshotApprovalNodes = new Map(
    snapshotNodes
      .filter((node) => node.type === "approval")
      .map((node) => [String(node.id), node])
  );

  if (
    this.workerLease &&
    (!this.workerLease.token || !this.workerLease.expiresAt)
  ) {
    this.invalidate(
      "workerLease",
      "Worker lease requires both token and expiresAt"
    );
  }

  const approvalNodeIds = new Set();

  for (const approvalState of this.approvalStates || []) {
    if (approvalNodeIds.has(String(approvalState.nodeId))) {
      this.invalidate(
        "approvalStates",
        `Approval state for node "${approvalState.nodeId}" must be unique`
      );
    }
    approvalNodeIds.add(String(approvalState.nodeId));

    const snapshotNode = snapshotApprovalNodes.get(
      String(approvalState.nodeId)
    );

    if (!snapshotNode) {
      this.invalidate(
        "approvalStates",
        `Approval state nodeId "${approvalState.nodeId}" must identify an approval node in workflowSnapshot.nodes`
      );
    }

    const requiredApprovers = approvalState.requiredApprovers || [];
    const requiredApproverIds = new Set(
      requiredApprovers.map((id) => id.toString())
    );

    if (requiredApprovers.length < 1) {
      this.invalidate(
        "approvalStates",
        `Approval state "${approvalState.nodeId}" requires at least one approver`
      );
    }

    if (requiredApproverIds.size !== requiredApprovers.length) {
      this.invalidate(
        "approvalStates",
        `Required approvers for approval node "${approvalState.nodeId}" must be unique`
      );
    }

    const responseUserIds = new Set();

    for (const response of approvalState.responses || []) {
      if (!response.user) {
        continue;
      }

      const responseUserId = response.user.toString();

      if (!requiredApproverIds.has(responseUserId)) {
        this.invalidate(
          "approvalStates",
          `Response user "${responseUserId}" is not an approver for approval node "${approvalState.nodeId}"`
        );
      }

      if (responseUserIds.has(responseUserId)) {
        this.invalidate(
          "approvalStates",
          `User "${responseUserId}" may respond only once to approval node "${approvalState.nodeId}"`
        );
      }
      responseUserIds.add(responseUserId);
    }

    if (
      approvalState.resolution !== "unresolved" &&
      !approvalState.resolvedAt
    ) {
      this.invalidate(
        "approvalStates",
        `Resolved approval node "${approvalState.nodeId}" must have resolvedAt`
      );
    }

    if (
      approvalState.resolution === "unresolved" &&
      approvalState.resolvedAt
    ) {
      this.invalidate(
        "approvalStates",
        `Unresolved approval node "${approvalState.nodeId}" must not have resolvedAt`
      );
    }

    if (
      approvalState.resumeClaimed &&
      approvalState.resolution !== "approved"
    ) {
      this.invalidate(
        "approvalStates",
        `Approval resume can be claimed only for approved node "${approvalState.nodeId}"`
      );
    }
  }

  if (
    this.workflowVersion &&
    this.workflowSnapshot &&
    this.workflowSnapshot.version !== this.workflowVersion
  ) {
    this.invalidate(
      "workflowSnapshot.version",
      "workflowSnapshot.version must match workflowVersion"
  );
  }

  if (terminalStatuses.has(this.status) && !this.completedAt) {
    this.invalidate(
      "completedAt",
      "Terminal executions must have a completion timestamp"
    );
  }

  if (
    (this.status === "running" ||
      this.status === "waiting_for_approval") &&
    !this.startedAt
  ) {
    this.invalidate(
      "startedAt",
      "Running and approval-waiting executions must have a start timestamp"
    );
  }

  if (this.status === "pending" && this.startedAt) {
    this.invalidate(
      "startedAt",
      "A pending execution cannot have a start timestamp"
    );
  }

  if (
    (this.status === "running" ||
      this.status === "waiting_for_approval") &&
    !this.currentNodeId
  ) {
    this.invalidate(
      "currentNodeId",
      "Running and approval-waiting executions must identify a current node"
    );
  }

  if (this.progress) {
    if (this.progress.completedNodes > this.progress.totalNodes) {
      this.invalidate(
        "progress.completedNodes",
        "Completed node count cannot exceed total node count"
      );
    }

    const expectedPercentage =
      this.progress.totalNodes === 0
        ? 0
        : Math.round(
            (this.progress.completedNodes / this.progress.totalNodes) * 100
          );

    if (this.progress.percentage !== expectedPercentage) {
      this.invalidate(
        "progress.percentage",
        "Progress percentage must match completedNodes divided by totalNodes"
      );
    }
  }
});

executionSchema.index({ workflow: 1, createdAt: -1 });
executionSchema.index({ workflow: 1, workflowVersion: -1, createdAt: -1 });
executionSchema.index({ initiatedBy: 1, createdAt: -1 });
executionSchema.index({ status: 1, createdAt: -1 });
executionSchema.index({ workflow: 1, status: 1, createdAt: -1 });
executionSchema.index({ status: 1, currentNodeId: 1, createdAt: -1 });
executionSchema.index({ workflow: 1, initiatedBy: 1, createdAt: -1 });

module.exports = mongoose.model("Execution", executionSchema);
