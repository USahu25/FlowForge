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

const pointSchema = new mongoose.Schema(
  {
    x: { type: Number, required: true },
    y: { type: Number, required: true }
  },
  { _id: false, strict: "throw" }
);

const startConfigSchema = new mongoose.Schema(
  {},
  { _id: false, strict: "throw" }
);

const taskConfigSchema = new mongoose.Schema(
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

taskConfigSchema.pre("validate", function () {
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

const approvalConfigSchema = new mongoose.Schema(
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

const conditionRuleSchema = new mongoose.Schema(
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

const conditionConfigSchema = new mongoose.Schema(
  {
    rules: {
      type: [conditionRuleSchema],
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

const endConfigSchema = new mongoose.Schema(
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

const nodeSchema = new mongoose.Schema(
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
      type: pointSchema,
      required: true,
      default: { x: 0, y: 0 }
    }
  },
  {
    discriminatorKey: "type",
    _id: false,
    strict: "throw"
  }
);

const edgeSchema = new mongoose.Schema(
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

const workflowSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Workflow name is required"],
      trim: true,
      minlength: [2, "Workflow name must be at least 2 characters"],
      maxlength: [100, "Workflow name cannot exceed 100 characters"]
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1000, "Description cannot exceed 1000 characters"],
      default: ""
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Workflow owner is required"],
      index: true
    },
    nodes: {
      type: [nodeSchema],
      default: [],
      validate: [
        {
          validator(nodes) {
            return nodes.length <= 500;
          },
          message: "A workflow cannot contain more than 500 nodes"
        }
      ]
    },
    edges: {
      type: [edgeSchema],
      default: [],
      validate: [
        {
          validator(edges) {
            return edges.length <= 1000;
          },
          message: "A workflow cannot contain more than 1000 edges"
        }
      ]
    },
    status: {
      type: String,
      enum: ["draft", "published"],
      default: "draft",
      index: true
    },
    publishedAt: {
      type: Date,
      default: undefined
    },
    version: {
      type: Number,
      default: 1,
      min: [1, "Version must be at least 1"],
      validate: {
        validator(value) {
          return Number.isInteger(value);
        },
        message: "Version must be a positive integer"
      }
    }
  },
  { timestamps: true }
);

workflowSchema.path("nodes").discriminator(
  "start",
  new mongoose.Schema(
    { config: { type: startConfigSchema, default: {} } },
    { _id: false, strict: "throw" }
  )
);

workflowSchema.path("nodes").discriminator(
  "task",
  new mongoose.Schema(
    { config: { type: taskConfigSchema, default: {} } },
    { _id: false, strict: "throw" }
  )
);

workflowSchema.path("nodes").discriminator(
  "approval",
  new mongoose.Schema(
    { config: { type: approvalConfigSchema, default: undefined } },
    { _id: false, strict: "throw" }
  )
);

workflowSchema.path("nodes").discriminator(
  "condition",
  new mongoose.Schema(
    { config: { type: conditionConfigSchema, default: undefined } },
    { _id: false, strict: "throw" }
  )
);

workflowSchema.path("nodes").discriminator(
  "end",
  new mongoose.Schema(
    { config: { type: endConfigSchema, default: {} } },
    { _id: false, strict: "throw" }
  )
);

workflowSchema.pre("validate", function () {
  const nodes = this.nodes || [];
  const edges = this.edges || [];

  const nodeIds = nodes.map((node) => node.id);
  const uniqueNodeIds = new Set(nodeIds);

  if (uniqueNodeIds.size !== nodeIds.length) {
    this.invalidate("nodes", "Node IDs must be unique");
  }

  const edgeIds = edges.map((edge) => edge.id);
  const uniqueEdgeIds = new Set(edgeIds);

  if (uniqueEdgeIds.size !== edgeIds.length) {
    this.invalidate("edges", "Edge IDs must be unique");
  }

  for (const edge of edges) {
    if (!uniqueNodeIds.has(edge.source)) {
      this.invalidate(
        "edges",
        `Edge "${edge.id}" has unknown source node "${edge.source}"`
      );
    }

    if (!uniqueNodeIds.has(edge.target)) {
      this.invalidate(
        "edges",
        `Edge "${edge.id}" has unknown target node "${edge.target}"`
      );
    }

    if (edge.source === edge.target) {
      this.invalidate(
        "edges",
        `Edge "${edge.id}" cannot connect a node to itself`
      );
    }
  }

  for (const node of nodes) {
    if (node.type !== "condition") {
      const hasBranch = edges.some(
        (edge) => edge.source === node.id && edge.branch !== undefined
      );

      if (hasBranch) {
        this.invalidate(
          "edges",
          "Only Condition node edges may have a true or false branch"
        );
      }
    }
  }

  if (this.status !== "published") {
    return;
  }

  const startNodes = nodes.filter((node) => node.type === "start");
  if (startNodes.length !== 1) {
    this.invalidate(
      "nodes",
      "A published workflow must contain exactly one Start node"
    );
  }

  const endNodes = nodes.filter((node) => node.type === "end");
  if (endNodes.length < 1) {
    this.invalidate(
      "nodes",
      "A published workflow must contain at least one End node"
    );
  }

  for (const node of nodes) {
    if (node.type === "condition") {
      const outgoing = edges.filter((edge) => edge.source === node.id);
      const branches = outgoing
        .map((edge) => edge.branch)
        .filter((branch) => branch !== undefined);

      if (!node.config || !node.config.rules || node.config.rules.length < 1) {
        this.invalidate(
          "nodes",
          `Condition node "${node.id}" requires at least one condition rule`
        );
      }

      if (outgoing.length !== 2) {
        this.invalidate(
          "nodes",
          `Condition node "${node.id}" must have exactly two outgoing branches`
        );
      }

      if (
        !branches.includes(true) ||
        !branches.includes(false) ||
        branches.length !== 2
      ) {
        this.invalidate(
          "nodes",
          `Condition node "${node.id}" must have explicit true and false branches`
        );
      }
    }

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
  }
});

workflowSchema.index({ owner: 1, status: 1 });
workflowSchema.index({ owner: 1, updatedAt: -1 });
workflowSchema.index({ status: 1, updatedAt: -1 });

module.exports = mongoose.model("Workflow", workflowSchema);
