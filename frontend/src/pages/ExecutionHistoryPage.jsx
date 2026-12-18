import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Clock3, RefreshCw, Workflow } from "lucide-react";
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

function statusClass(status = "") {
  return status === "completed" ? "published" :
    ["running", "pending", "waiting_for_approval"].includes(status) ? "draft" :
      "execution-failed";
}

export default function ExecutionHistoryPage() {
  const [executions, setExecutions] = useState([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  async function loadExecutions(nextPage = page, quiet = false) {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/executions", {
        params: { page: nextPage, limit: 10 }
      });
      setExecutions(data.executions || []);
      setPage(data.page || nextPage);
      setPages(data.pages || 1);
      setTotal(data.total || 0);
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadExecutions(1);
  }, []);

  return (
    <div className="page-content">
      <div className="page-heading">
        <div>
          <span className="eyebrow">WORKFLOW ACTIVITY</span>
          <h1 className="page-title">Execution history</h1>
          <p className="page-subtitle">Track runs you started and approvals assigned to you.</p>
        </div>
        <button className="button-secondary" onClick={() => loadExecutions(page, true)} disabled={loading || refreshing}>
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      <section className="workflow-section">
        <div className="section-heading">
          <div>
            <h2 className="section-title">All executions</h2>
            <p className="section-caption">{total} {total === 1 ? "execution" : "executions"} accessible to you</p>
          </div>
        </div>

        {error && <div role="alert" className="alert-error mb-4">{error}</div>}
        {loading ? (
          <div className="loading-panel"><span className="spinner" /> Loading executions…</div>
        ) : executions.length === 0 ? (
          <div className="empty-panel">
            <div className="empty-icon"><Workflow size={23} /></div>
            <h3>No executions yet</h3>
            <p>Run a published workflow and its progress will appear here.</p>
            <Link to="/" className="button-secondary mt-5">Browse workflows</Link>
          </div>
        ) : (
          <>
            <div className="execution-list">
              {executions.map((execution) => (
                <Link className="execution-row" to={`/executions/${execution.id}`} key={execution.id}>
                  <span className="workflow-card-icon"><Workflow size={17} /></span>
                  <span className="execution-row-main">
                    <span className="execution-row-title">{execution.workflowName || "Workflow run"}</span>
                    <span className="execution-row-meta">
                      <Clock3 size={12} /> {formatDate(execution.createdAt)}
                      <span className="execution-separator">·</span>
                      {execution.progress?.completedNodes ?? 0}/{execution.progress?.totalNodes ?? 0} steps
                    </span>
                  </span>
                  <span className={`status-pill ${statusClass(execution.status)}`}>
                    <span />{String(execution.status || "unknown").replaceAll("_", " ")}
                  </span>
                  <span className="execution-row-progress">{execution.progress?.percentage ?? 0}%</span>
                  <ArrowRight size={15} className="text-slate-300" />
                </Link>
              ))}
            </div>
            <div className="pagination-bar">
              <span>Page {page} of {pages}</span>
              <div className="flex gap-2">
                <button className="button-secondary" onClick={() => loadExecutions(page - 1)} disabled={page <= 1 || loading}>Previous</button>
                <button className="button-secondary" onClick={() => loadExecutions(page + 1)} disabled={page >= pages || loading}>Next</button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
