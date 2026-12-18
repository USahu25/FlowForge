const mongoose = require("mongoose");
const Execution = require("../models/Execution");
const workflowExecutionService = require("../services/workflowExecutionService");
const workflowApprovalService = require("../services/workflowApprovalService");
const { toPublicExecution } = require("./executionController");

const PENDING_FIELDS =
  "_id workflow workflowVersion workflowSnapshot.name status currentNodeId approvalStates createdAt";
const EXECUTION_RESPONSE_FIELDS =
  "_id workflow workflowVersion workflowSnapshot.name initiatedBy status currentNodeId progress approvalStates nodeLogs startedAt completedAt createdAt updatedAt";
const CONFLICT_CODES = new Set([
  "EXECUTION_NOT_WAITING",
  "APPROVAL_NODE_NOT_CURRENT",
  "APPROVAL_ALREADY_RESOLVED",
  "DUPLICATE_RESPONSE",
  "APPROVAL_RESPONSE_NOT_ACCEPTED",
  "APPROVAL_RESOLUTION_CONFLICT"
]);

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

function sendApprovalError(error, res, next) {
  const validationCodes = [
    "INVALID_EXECUTION_ID",
    "INVALID_APPROVAL_NODE_ID",
    "INVALID_USER_ID",
    "INVALID_DECISION"
  ];
  if (error && validationCodes.includes(error.code)) {
    return res.status(400).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }
  if (
    error &&
    ["EXECUTION_NOT_FOUND", "APPROVAL_STATE_NOT_FOUND"].includes(error.code)
  ) {
    return res.status(404).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }
  if (error && error.code === "NOT_AN_APPROVER") {
    return res.status(403).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }
  if (error && CONFLICT_CODES.has(error.code)) {
    return res.status(409).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }
  return next(error);
}

function createApprovalController({
  approvalService = workflowApprovalService,
  executionService = workflowExecutionService,
  ExecutionModel = Execution
} = {}) {
  async function listPendingApprovals(req, res, next) {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    try {
      const executions = await ExecutionModel.find({
        status: "waiting_for_approval",
        approvalStates: {
          $elemMatch: {
            resolution: "unresolved",
            requiredApprovers: userId,
            responses: {
              $not: {
                $elemMatch: { user: userId }
              }
            }
          }
        }
      })
        .select(PENDING_FIELDS)
        .sort({ createdAt: -1 })
        .lean();

      const userIdString = idString(userId);
      const approvals = [];
      for (const execution of executions) {
        const approval = (execution.approvalStates || []).find(
          (state) =>
            idString(state.nodeId) === idString(execution.currentNodeId) &&
            state.resolution === "unresolved" &&
            (state.requiredApprovers || []).some(
              (approver) => idString(approver) === userIdString
            ) &&
            !(state.responses || []).some(
              (response) => idString(response.user) === userIdString
            )
        );
        if (!approval) continue;

        approvals.push({
          executionId: idString(execution._id),
          workflowId: idString(execution.workflow),
          workflowName: execution.workflowSnapshot
            ? execution.workflowSnapshot.name
            : undefined,
          workflowVersion: execution.workflowVersion,
          status: execution.status,
          nodeId: approval.nodeId,
          decisionMode: approval.decisionMode,
          revision: approval.revision,
          createdAt: execution.createdAt
        });
      }

      return res.status(200).json({
        success: true,
        approvals
      });
    } catch (error) {
      return next(error);
    }
  }

  async function respondToApproval(req, res, next) {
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
      (field) => field !== "decision"
    );
    if (unexpectedFields.length > 0) {
      return res.status(400).json({
        success: false,
        code: "INVALID_REQUEST",
        message: `Unexpected request fields: ${unexpectedFields.join(", ")}`
      });
    }
    if (!["approve", "reject"].includes(req.body.decision)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_DECISION",
        message: "Decision must be approve or reject."
      });
    }

    try {
      let execution = await approvalService.submitApprovalResponse(
        req.params.executionId,
        req.params.nodeId,
        userId,
        req.body.decision
      );

      const approval = (execution.approvalStates || []).find(
        (state) => idString(state.nodeId) === req.params.nodeId
      );
      if (
        execution.status === "running" &&
        approval &&
        approval.resolution === "approved"
      ) {
        const executionId = idString(execution._id);
        const resumed = await executionService.executeExecution(executionId);
        if (resumed) {
          execution = resumed;
        } else {
          const latest = await ExecutionModel.findById(executionId)
            .select(EXECUTION_RESPONSE_FIELDS)
            .lean();
          if (!latest) {
            return res.status(404).json({
              success: false,
              message: "Execution not found after approval response."
            });
          }
          execution = latest;
        }
      }

      return res.status(200).json({
        success: true,
        execution: toPublicExecution(execution, idString(userId))
      });
    } catch (error) {
      return sendApprovalError(error, res, next);
    }
  }

  return { listPendingApprovals, respondToApproval };
}

const controller = createApprovalController();

module.exports = {
  ...controller,
  createApprovalController
};
