const mongoose = require("mongoose");
const Execution = require("../models/Execution");
const { calculateProgress } = require("./workflowExecutionService");

class WorkflowApprovalError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WorkflowApprovalError";
    this.code = code;
  }
}

function toPlainDocument(document) {
  return document && typeof document.toObject === "function"
    ? document.toObject({ depopulate: true })
    : document;
}

function idString(value) {
  return value === undefined || value === null ? "" : String(value);
}

function findApprovalState(execution, nodeId) {
  const approvalStates = execution && execution.approvalStates;
  if (!Array.isArray(approvalStates)) {
    return null;
  }
  return approvalStates.find(
    (approval) => idString(approval.nodeId) === String(nodeId)
  ) || null;
}

function getResolution(approvalState) {
  const approverIds = new Set(
    (approvalState.requiredApprovers || []).map(idString)
  );
  const responses = approvalState.responses || [];
  const responseByUser = new Map(
    responses.map((response) => [idString(response.user), response.decision])
  );

  if (approvalState.decisionMode === "all") {
    if (responses.some((response) => response.decision === "reject")) {
      return "rejected";
    }
    if (
      [...approverIds].every(
        (approverId) => responseByUser.get(approverId) === "approve"
      )
    ) {
      return "approved";
    }
    return "unresolved";
  }

  if (approvalState.decisionMode === "any") {
    if (responses.some((response) => response.decision === "approve")) {
      return "approved";
    }
    if (
      [...approverIds].every(
        (approverId) => responseByUser.get(approverId) === "reject"
      )
    ) {
      return "rejected";
    }
  }

  return "unresolved";
}

function findNormalSuccessor(execution, nodeId) {
  const snapshot = execution.workflowSnapshot || {};
  const nodes = Array.isArray(snapshot.nodes) ? snapshot.nodes : [];
  const edges = Array.isArray(snapshot.edges) ? snapshot.edges : [];
  const node = nodes.find(
    (candidate) =>
      candidate.type === "approval" &&
      idString(candidate.id) === String(nodeId)
  );
  if (!node) {
    throw new WorkflowApprovalError(
      "INVALID_APPROVAL_NODE",
      "Approval node is missing from the execution snapshot."
    );
  }

  const outgoing = edges.filter(
    (edge) => idString(edge.source) === String(nodeId)
  );
  if (
    outgoing.length !== 1 ||
    outgoing[0].branch !== undefined ||
    !outgoing[0].target ||
    !nodes.some(
      (candidate) => idString(candidate.id) === idString(outgoing[0].target)
    )
  ) {
    throw new WorkflowApprovalError(
      "INVALID_APPROVAL_TRAVERSAL",
      "Approval node must have exactly one valid normal successor."
    );
  }

  return String(outgoing[0].target);
}

function findWaitingApprovalLog(nodeLogs, nodeId) {
  const matches = (nodeLogs || []).filter(
    (log) =>
      idString(log.nodeId) === String(nodeId) &&
      log.nodeType === "approval" &&
      log.status === "waiting_for_approval"
  );
  if (matches.length !== 1) {
    throw new WorkflowApprovalError(
      "INVALID_APPROVAL_LOG",
      "Execution must contain exactly one waiting log for this Approval node."
    );
  }
  return matches[0];
}

function createApprovalFilter(executionId, nodeId, userId) {
  return {
    _id: executionId,
    status: "waiting_for_approval",
    currentNodeId: nodeId,
    workerLease: { $exists: false },
    approvalStates: {
      $elemMatch: {
        nodeId,
        resolution: "unresolved",
        requiredApprovers: userId,
        responses: {
          $not: {
            $elemMatch: { user: userId }
          }
        }
      }
    }
  };
}

function createResolutionFilter(executionId, nodeId, revision) {
  return {
    _id: executionId,
    status: "waiting_for_approval",
    currentNodeId: nodeId,
    workerLease: { $exists: false },
    approvalStates: {
      $elemMatch: {
        nodeId,
        revision,
        resolution: "unresolved",
        resumeClaimed: false
      }
    }
  };
}

function createWorkflowApprovalService({
  ExecutionModel = Execution,
  now = () => new Date()
} = {}) {
  async function loadExecution(executionId) {
    const execution = await ExecutionModel.findById(executionId);
    if (!execution) {
      throw new WorkflowApprovalError(
        "EXECUTION_NOT_FOUND",
        "Execution was not found."
      );
    }
    return execution;
  }

  function validateResponseRequest(executionId, nodeId, userId, decision) {
    if (!mongoose.isValidObjectId(executionId)) {
      throw new WorkflowApprovalError(
        "INVALID_EXECUTION_ID",
        "Execution ID must be a valid ObjectId."
      );
    }
    if (
      typeof nodeId !== "string" ||
      nodeId.trim().length === 0 ||
      nodeId.trim().length > 100
    ) {
      throw new WorkflowApprovalError(
        "INVALID_APPROVAL_NODE_ID",
        "Approval node ID must be a non-empty string of at most 100 characters."
      );
    }
    if (!mongoose.isValidObjectId(userId)) {
      throw new WorkflowApprovalError(
        "INVALID_USER_ID",
        "Approver ID must be a valid ObjectId."
      );
    }
    if (decision !== "approve" && decision !== "reject") {
      throw new WorkflowApprovalError(
        "INVALID_DECISION",
        "Approval decision must be approve or reject."
      );
    }
  }

  function rejectUnacceptedResponse(execution, nodeId, userId) {
    const state = toPlainDocument(execution);
    const approval = findApprovalState(state, nodeId);
    if (!state || state.status !== "waiting_for_approval") {
      throw new WorkflowApprovalError(
        "EXECUTION_NOT_WAITING",
        "Execution is not waiting for an approval response."
      );
    }
    if (String(state.currentNodeId) !== nodeId) {
      throw new WorkflowApprovalError(
        "APPROVAL_NODE_NOT_CURRENT",
        "Approval node is not the current execution node."
      );
    }
    if (!approval) {
      throw new WorkflowApprovalError(
        "APPROVAL_STATE_NOT_FOUND",
        "Approval state was not found for this node."
      );
    }
    if (approval.resolution !== "unresolved") {
      throw new WorkflowApprovalError(
        "APPROVAL_ALREADY_RESOLVED",
        "Approval node has already been resolved."
      );
    }
    if (
      !(approval.requiredApprovers || []).some(
        (approver) => idString(approver) === userId
      )
    ) {
      throw new WorkflowApprovalError(
        "NOT_AN_APPROVER",
        "User is not a required approver for this node."
      );
    }
    if (
      (approval.responses || []).some(
        (response) => idString(response.user) === userId
      )
    ) {
      throw new WorkflowApprovalError(
        "DUPLICATE_RESPONSE",
        "User has already responded to this approval node."
      );
    }
    throw new WorkflowApprovalError(
      "APPROVAL_RESPONSE_NOT_ACCEPTED",
      "Approval response was not accepted because the execution state changed."
    );
  }

  async function resolveApproval(executionId, nodeId) {
    while (true) {
      const currentDocument = await loadExecution(executionId);
      const current = toPlainDocument(currentDocument);
      const approvalState = findApprovalState(current, nodeId);
      if (!approvalState) {
        throw new WorkflowApprovalError(
          "APPROVAL_STATE_NOT_FOUND",
          "Approval state was not found for this node."
        );
      }

      if (approvalState.resolution !== "unresolved") {
        return currentDocument;
      }
      if (
        current.status !== "waiting_for_approval" ||
        String(current.currentNodeId) !== nodeId
      ) {
        throw new WorkflowApprovalError(
          "EXECUTION_NOT_WAITING",
          "Execution is no longer waiting at this approval node."
        );
      }

      const resolution = getResolution(approvalState);
      if (resolution === "unresolved") {
        return currentDocument;
      }

      const successor = findNormalSuccessor(current, nodeId);
      const nodeLogs = (current.nodeLogs || []).map((log) => ({ ...log }));
      const approvalLog = findWaitingApprovalLog(nodeLogs, nodeId);
      const resolvedAt = now();
      const approved = resolution === "approved";
      approvalLog.status = approved ? "completed" : "failed";
      approvalLog.timestamp = resolvedAt;
      approvalLog.completedAt = resolvedAt;
      approvalLog.output = { decision: resolution };

      const approvalStates = (current.approvalStates || []).map((state) => ({
        ...state,
        requiredApprovers: [...(state.requiredApprovers || [])],
        responses: (state.responses || []).map((response) => ({
          ...response
        }))
      }));
      const stateIndex = approvalStates.findIndex(
        (state) => String(state.nodeId) === nodeId
      );
      if (stateIndex < 0) {
        throw new WorkflowApprovalError(
          "APPROVAL_STATE_NOT_FOUND",
          "Approval state was not found for this node."
        );
      }
      approvalStates[stateIndex] = {
        ...approvalStates[stateIndex],
        resolution,
        resolvedAt,
        resumeClaimed: approved
      };

      const update = {
        $set: {
          "context.approved": approved,
          approvalStates,
          nodeLogs,
          progress: calculateProgress(
            nodeLogs,
            current.progress ? current.progress.totalNodes : 0
          ),
          status: approved ? "running" : "failed",
          ...(approved
            ? { currentNodeId: successor }
            : { completedAt: resolvedAt })
        },
        $unset: {
          workerLease: 1,
          ...(approved ? { completedAt: 1 } : {})
        }
      };

      const updated = await ExecutionModel.findOneAndUpdate(
        createResolutionFilter(executionId, nodeId, approvalState.revision),
        update,
        { new: true, runValidators: true }
      );
      if (updated) {
        return updated;
      }

      const latestDocument = await loadExecution(executionId);
      const latest = toPlainDocument(latestDocument);
      const latestApproval = findApprovalState(latest, nodeId);
      if (
        !latestApproval ||
        latest.status !== "waiting_for_approval" ||
        String(latest.currentNodeId) !== nodeId
      ) {
        if (latestApproval && latestApproval.resolution !== "unresolved") {
          return latestDocument;
        }
        throw new WorkflowApprovalError(
          "APPROVAL_RESOLUTION_CONFLICT",
          "Approval state changed before it could be resolved."
        );
      }
      if (latestApproval.revision === approvalState.revision) {
        throw new WorkflowApprovalError(
          "APPROVAL_RESOLUTION_CONFLICT",
          "Approval resolution compare-and-set did not match the current revision."
        );
      }
    }
  }

  async function submitApprovalResponse(
    executionId,
    nodeId,
    userId,
    decision
  ) {
    validateResponseRequest(executionId, nodeId, userId, decision);
    const normalizedNodeId = nodeId.trim();
    const normalizedUserId = new mongoose.Types.ObjectId(userId);
    const accepted = await ExecutionModel.findOneAndUpdate(
      createApprovalFilter(
        executionId,
        normalizedNodeId,
        normalizedUserId
      ),
      {
        $push: {
          "approvalStates.$.responses": {
            user: normalizedUserId,
            decision,
            respondedAt: now()
          }
        },
        $inc: {
          "approvalStates.$.revision": 1
        }
      },
      { new: true, runValidators: true }
    );

    if (!accepted) {
      const current = await loadExecution(executionId);
      rejectUnacceptedResponse(
        current,
        normalizedNodeId,
        String(normalizedUserId)
      );
    }

    return resolveApproval(executionId, normalizedNodeId);
  }

  return {
    submitApprovalResponse,
    resolveApproval
  };
}

const defaultService = createWorkflowApprovalService();

module.exports = {
  ...defaultService,
  createWorkflowApprovalService,
  getResolution,
  createApprovalFilter,
  createResolutionFilter,
  WorkflowApprovalError
};
