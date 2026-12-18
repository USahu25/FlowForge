const mongoose = require("mongoose");
const Execution = require("../models/Execution");
const workflowExecutionService = require("../services/workflowExecutionService");

const EXECUTION_FIELDS =
  "_id workflow workflowVersion workflowSnapshot.name initiatedBy status currentNodeId progress approvalStates nodeLogs startedAt completedAt createdAt updatedAt";
const CREATE_FIELDS = new Set(["workflowId", "input"]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function idString(value) {
  return value === undefined || value === null ? "" : String(value);
}

function getUserId(req) {
  const value = req.user && req.user._id;
  return value && mongoose.isValidObjectId(value) ? value : null;
}

function parsePagination(query) {
  const rawPage = query.page === undefined ? "1" : String(query.page);
  const rawLimit = query.limit === undefined ? "20" : String(query.limit);
  if (!/^\d+$/.test(rawPage) || !/^\d+$/.test(rawLimit)) return null;

  const page = Number(rawPage);
  const limit = Number(rawLimit);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    return null;
  }
  return { page, limit };
}

function toPlainDocument(document) {
  return document && typeof document.toObject === "function"
    ? document.toObject({ depopulate: true })
    : document;
}

function publicApprovalState(approval, userId, includeAll) {
  const approvers = approval.requiredApprovers || [];
  const viewerIsApprover = approvers.some(
    (approver) => idString(approver) === userId
  );
  if (!includeAll && !viewerIsApprover) return null;

  const ownResponse = (approval.responses || []).find(
    (response) => idString(response.user) === userId
  );

  return {
    nodeId: approval.nodeId,
    revision: approval.revision,
    decisionMode: approval.decisionMode,
    resolution: approval.resolution,
    requiredApproverCount: approvers.length,
    responseCount: (approval.responses || []).length,
    currentUserAssigned: viewerIsApprover,
    currentUserResponse: ownResponse ? ownResponse.decision : null
  };
}

function toPublicExecution(document, userId) {
  const execution = toPlainDocument(document);
  if (!execution) return null;

  const isInitiator = idString(execution.initiatedBy) === userId;
  return {
    id: idString(execution._id),
    workflowId: idString(execution.workflow),
    workflowName: execution.workflowSnapshot
      ? execution.workflowSnapshot.name
      : undefined,
    workflowVersion: execution.workflowVersion,
    status: execution.status,
    currentNodeId: execution.currentNodeId,
    progress: execution.progress,
    nodeLogs: execution.nodeLogs || [],
    approvalStates: (execution.approvalStates || [])
      .map((approval) => publicApprovalState(approval, userId, isInitiator))
      .filter(Boolean),
    startedAt: execution.startedAt,
    completedAt: execution.completedAt,
    createdAt: execution.createdAt,
    updatedAt: execution.updatedAt
  };
}

function sendExecutionError(error, res, next) {
  if (error && error.name === "GraphValidationError") {
    return res.status(400).json({
      success: false,
      code: error.code || "INVALID_WORKFLOW",
      message: error.message
    });
  }

  if (error && error.name === "ValidationError") {
    const message = Object.values(error.errors || {})[0]?.message ||
      "Execution request failed validation.";
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message
    });
  }

  if (error && error.code === "PUBLISHED_WORKFLOW_NOT_FOUND") {
    return res.status(404).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }

  if (
    error &&
    ["INVALID_ID", "INVALID_INPUT", "INVALID_WORKFLOW"].includes(error.code)
  ) {
    return res.status(400).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }

  return next(error);
}

function createExecutionController({
  executionService = workflowExecutionService,
  ExecutionModel = Execution
} = {}) {
  async function startExecution(req, res, next) {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    if (!isObject(req.body)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_REQUEST",
        message: "Request body must be a JSON object."
      });
    }

    const unexpectedFields = Object.keys(req.body).filter(
      (field) => !CREATE_FIELDS.has(field)
    );
    if (unexpectedFields.length > 0) {
      return res.status(400).json({
        success: false,
        code: "INVALID_REQUEST",
        message: `Unexpected request fields: ${unexpectedFields.join(", ")}`
      });
    }

    if (
      typeof req.body.workflowId !== "string" ||
      !mongoose.isValidObjectId(req.body.workflowId)
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_ID",
        message: "workflowId must be a valid ObjectId."
      });
    }

    const input = req.body.input === undefined ? {} : req.body.input;
    if (!isObject(input)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_INPUT",
        message: "input must be a JSON object."
      });
    }

    try {
      const created = await executionService.startExecution(
        req.body.workflowId,
        userId,
        input
      );
      const executed = await executionService.executeExecution(
        idString(created._id)
      );
      const current = executed || await ExecutionModel.findById(created._id)
        .select(EXECUTION_FIELDS)
        .lean();

      if (!current) {
        return res.status(500).json({
          success: false,
          message: "Execution was created but could not be loaded."
        });
      }

      return res.status(201).json({
        success: true,
        execution: toPublicExecution(current, idString(userId))
      });
    } catch (error) {
      return sendExecutionError(error, res, next);
    }
  }

  async function listExecutions(req, res, next) {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    const pagination = parsePagination(req.query);
    if (!pagination) {
      return res.status(400).json({
        success: false,
        code: "INVALID_PAGINATION",
        message: "Page must be positive and limit must be between 1 and 100."
      });
    }

    try {
      const filter = {
        $or: [
          { initiatedBy: userId },
          { "approvalStates.requiredApprovers": userId }
        ]
      };
      const { page, limit } = pagination;
      const [executions, total] = await Promise.all([
        ExecutionModel.find(filter)
          .select(EXECUTION_FIELDS)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        ExecutionModel.countDocuments(filter)
      ]);

      return res.status(200).json({
        success: true,
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        executions: executions.map((execution) =>
          toPublicExecution(execution, idString(userId))
        )
      });
    } catch (error) {
      return next(error);
    }
  }

  async function getExecution(req, res, next) {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_ID",
        message: "Execution ID must be a valid ObjectId."
      });
    }

    try {
      const execution = await ExecutionModel.findById(req.params.id)
        .select(EXECUTION_FIELDS)
        .lean();
      if (!execution) {
        return res.status(404).json({
          success: false,
          message: "Execution not found."
        });
      }

      const userIdString = idString(userId);
      const isInitiator = idString(execution.initiatedBy) === userIdString;
      const isApprover = (execution.approvalStates || []).some((approval) =>
        (approval.requiredApprovers || []).some(
          (approver) => idString(approver) === userIdString
        )
      );
      if (!isInitiator && !isApprover) {
        return res.status(404).json({
          success: false,
          message: "Execution not found."
        });
      }

      return res.status(200).json({
        success: true,
        execution: toPublicExecution(execution, userIdString)
      });
    } catch (error) {
      return next(error);
    }
  }

  return { startExecution, listExecutions, getExecution };
}

const controller = createExecutionController();

module.exports = {
  ...controller,
  createExecutionController,
  parsePagination,
  toPublicExecution
};
