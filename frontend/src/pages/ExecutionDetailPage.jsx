import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Clock3,
  RefreshCw,
  Workflow,
  XCircle
} from "lucide-react";
import api, { getApiError } from "../api/client";

const ACTIVE_STATUSES = new Set(["running", "waiting_for_approval"]);

function formatDate(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function statusClass(status = "") {
  if (status === "completed") return "published";
  if (ACTIVE_STATUSES.has(status) || status === "pending") return "draft";
  return "execution-failed";
}

function safeLogOutput(log) {
  if (log.error?.message) return log.error.message;
  const output = log.output;
  if (!output || typeof output !== "object") return "";
  if (typeof output.message === "string") return output.message;
  if (typeof output.decision === "string") return `Decision: ${output.decision}`;
  if (typeof output.status === "string") return `Status: ${output.status}`;
  if (typeof output.branch === "boolean") return `Branch: ${output.branch ? "True" : "False"}`;
  if (typeof output.action === "string") return `Action: ${output.action.replaceAll("_", " ")}`;
  if (output.reason === "condition_branch_not_selected") return "Skipped branch";
  return "";
}

export default function ExecutionDetailPage() {
  const { id } = useParams();
  const [execution, setExecution] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    let timer;
    let lastStatus = null;

    async function refresh() {
      try {
        const { data } = await api.get(`/executions/${id}`);
        if (!active) return;
        lastStatus = data.execution.status;
        setExecution(data.execution);
        setError("");
        setLoading(false);
        setRefreshing(false);
        if (ACTIVE_STATUSES.has(lastStatus)) {
          timer = setTimeout(refresh, 4000);
        }
      } catch (requestError) {
        if (!active) return;
        setError(getApiError(requestError));
        setLoading(false);
        setRefreshing(false);
        if (ACTIVE_STATUSES.has(lastStatus)) {
          timer = setTimeout(refresh, 6000);
        }
      }
    }

    setLoading(true);
    refresh();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [id, refreshKey]);

  const progress = execution?.progress || { completedNodes: 0, totalNodes: 0, percentage: 0 };
  const approval = execution?.approvalStates?.find((state) => state.nodeId === execution.currentNodeId);

  return (
    <div className="page-content">
      <div className="page-heading">
        <div>
          <Link to="/executions" className="back-link"><ArrowLeft size={14} /> Execution history</Link>
          <h1 className="page-title mt-3">{execution?.workflowName || "Execution details"}</h1>
          <p className="page-subtitle">Workflow version {execution?.workflowVersion ?? "—"} · Started {formatDate(execution?.startedAt || execution?.createdAt)}</p>
        </div>
        <button
          className="button-secondary"
          onClick={() => { setRefreshing(true); setRefreshKey((key) => key + 1); }}
          disabled={loading || refreshing}
        >
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && <div role="alert" className="alert-error mt-5">{error}</div>}
      {loading && !execution ? (
        <div className="loading-panel mt-6"><span className="spinner" /> Loading execution…</div>
      ) : execution ? (
        <>
          <div className="execution-summary-grid">
            <section className="execution-summary-card">
              <div className="execution-summary-heading">
                <span className="stat-icon stat-blue"><Workflow size={17} /></span>
                <span className="stat-label">Execution status</span>
              </div>
              <span className={`status-pill ${statusClass(execution.status)}`}>
                <span />{String(execution.status).replaceAll("_", " ")}
              </span>
              {execution.currentNodeId && <p className="execution-current">Current step: <strong>{execution.currentNodeId}</strong></p>}
              {execution.status === "waiting_for_approval" && (
                <Link to="/approvals" className="inline-link mt-3">Review pending approvals</Link>
              )}
            </section>
            <section className="execution-summary-card">
              <div className="execution-summary-heading">
                <span className="stat-icon stat-green"><CheckCircle2 size={17} /></span>
                <span className="stat-label">Progress</span>
              </div>
              <strong className="execution-percent">{progress.percentage ?? 0}%</strong>
              <div className="progress-track"><span style={{ width: `${Math.min(100, Math.max(0, progress.percentage || 0))}%` }} /></div>
              <p className="execution-muted">{progress.completedNodes ?? 0} of {progress.totalNodes ?? 0} nodes complete</p>
            </section>
            <section className="execution-summary-card">
              <div className="execution-summary-heading">
                <span className="stat-icon stat-amber"><Clock3 size={17} /></span>
                <span className="stat-label">Last updated</span>
              </div>
              <strong className="execution-date">{formatDate(execution.updatedAt)}</strong>
              <p className="execution-muted">{ACTIVE_STATUSES.has(execution.status) ? "Refreshes automatically while active" : `Finished ${formatDate(execution.completedAt)}`}</p>
            </section>
          </div>

          {approval && (
            <div className="current-approval-banner">
              <span className="approval-banner-icon"><Clock3 size={15} /></span>
              <span>This execution is waiting for an approval at <strong>{approval.nodeId}</strong>.</span>
              <Link to="/approvals" className="inline-link">Open approvals</Link>
            </div>
          )}

          <section className="workflow-section execution-logs-section">
            <div className="section-heading">
              <div>
                <h2 className="section-title">Node activity</h2>
                <p className="section-caption">A step-by-step record of this workflow run.</p>
              </div>
              <span className="execution-log-count">{execution.nodeLogs?.length || 0} logs</span>
            </div>
            {!execution.nodeLogs?.length ? (
              <div className="empty-panel compact-empty">
                <div className="empty-icon"><Clock3 size={20} /></div>
                <h3>No node activity yet</h3>
                <p>Execution logs will appear as the workflow progresses.</p>
              </div>
            ) : (
              <div className="node-log-list">
                {execution.nodeLogs.map((log, index) => {
                  const detail = safeLogOutput(log);
                  return (
                    <article className="node-log-row" key={`${log.nodeId}-${index}`}>
                      <span className={`node-log-icon ${log.status === "failed" ? "failed" : log.status === "completed" ? "complete" : "pending"}`}>
                        {log.status === "failed" ? <XCircle size={15} /> : <CheckCircle2 size={15} />}
                      </span>
                      <span className="node-log-main">
                        <span className="node-log-title">{log.nodeId}</span>
                        <span className="node-log-meta">{log.nodeType} · {formatDate(log.completedAt || log.timestamp)}</span>
                        {detail && <span className={`node-log-detail ${log.error ? "node-log-error" : ""}`}>{detail}</span>}
                      </span>
                      <span className={`status-pill ${statusClass(log.status)}`}>
                        <span />{String(log.status).replaceAll("_", " ")}
                      </span>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
