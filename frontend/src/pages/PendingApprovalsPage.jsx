import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Clock3, RefreshCw, ShieldCheck, X } from "lucide-react";
import api, { getApiError } from "../api/client";

function formatDate(value) {
  if (!value) return "Just now";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

export default function PendingApprovalsPage() {
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeKey, setActiveKey] = useState(null);
  const [error, setError] = useState("");
  const [updatedExecution, setUpdatedExecution] = useState(null);

  const loadApprovals = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/approvals/pending");
      setApprovals(data.approvals || []);
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  async function respond(approval, decision) {
    const key = `${approval.executionId}:${approval.nodeId}`;
    if (activeKey) return;
    setActiveKey(key);
    setError("");
    setUpdatedExecution(null);
    try {
      await api.post(
        `/approvals/${approval.executionId}/${encodeURIComponent(approval.nodeId)}/respond`,
        { decision }
      );
      const [executionResult] = await Promise.all([
        api.get(`/executions/${approval.executionId}`),
        loadApprovals(true)
      ]);
      setUpdatedExecution(executionResult.data.execution);
    } catch (requestError) {
      await loadApprovals(true);
      setError(getApiError(requestError));
    } finally {
      setActiveKey(null);
    }
  }

  return (
    <div className="page-content">
      <div className="page-heading">
        <div>
          <span className="eyebrow">YOUR ACTIONS</span>
          <h1 className="page-title">Pending approvals</h1>
          <p className="page-subtitle">Review workflow steps assigned to you and record a decision.</p>
        </div>
        <button className="button-secondary" onClick={() => loadApprovals(true)} disabled={loading || refreshing || Boolean(activeKey)}>
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && <div role="alert" className="alert-error mt-5">{error}</div>}
      {updatedExecution && (
        <section className="approval-updated-panel" role="status">
          <span className="stat-icon stat-green"><Check size={16} /></span>
          <span>
            <strong>{updatedExecution.workflowName || "Workflow execution"}</strong>
            <span className="block mt-1 text-xs text-slate-500">
              Updated status: {String(updatedExecution.status).replaceAll("_", " ")}
              {updatedExecution.progress && ` · ${updatedExecution.progress.percentage}% complete`}
            </span>
          </span>
          <Link to={`/executions/${updatedExecution.id}`} className="inline-link ml-auto">View execution</Link>
        </section>
      )}

      <section className="workflow-section">
        <div className="section-heading">
          <div>
            <h2 className="section-title">Needs your review</h2>
            <p className="section-caption">{approvals.length} {approvals.length === 1 ? "approval" : "approvals"} awaiting your response</p>
          </div>
        </div>

        {loading ? (
          <div className="loading-panel"><span className="spinner" /> Loading approvals…</div>
        ) : approvals.length === 0 ? (
          <div className="empty-panel">
            <div className="empty-icon"><ShieldCheck size={22} /></div>
            <h3>You're all caught up</h3>
            <p>Approvals assigned to you will appear here.</p>
          </div>
        ) : (
          <div className="approval-list">
            {approvals.map((approval) => {
              const key = `${approval.executionId}:${approval.nodeId}`;
              const busy = activeKey === key;
              return (
                <article className="approval-card" key={key}>
                  <span className="approval-card-icon"><ShieldCheck size={18} /></span>
                  <div className="approval-card-content">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3>{approval.workflowName || "Workflow approval"}</h3>
                      <span className="status-pill draft"><span />{approval.decisionMode === "any" ? "Any approver" : "All approvers"}</span>
                    </div>
                    <p className="approval-card-meta">
                      Step <strong>{approval.nodeId}</strong>
                      <span>·</span> Version {approval.workflowVersion}
                      <span>·</span> Requested {formatDate(approval.createdAt)}
                    </p>
                    <div className="approval-progress-note">
                      <Clock3 size={12} />
                      {approval.revision || 0} response{approval.revision === 1 ? "" : "s"} recorded
                    </div>
                    <div className="approval-actions">
                      <button className="button-primary approval-approve" onClick={() => respond(approval, "approve")} disabled={Boolean(activeKey)}>
                        {busy ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                        {busy ? "Submitting…" : "Approve"}
                      </button>
                      <button className="button-secondary approval-reject" onClick={() => respond(approval, "reject")} disabled={Boolean(activeKey)}>
                        {busy ? <RefreshCw size={14} className="animate-spin" /> : <X size={14} />}
                        Reject
                      </button>
                      <Link className="inline-link ml-auto" to={`/executions/${approval.executionId}`}>View execution</Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
