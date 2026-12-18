import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Clock3,
  LoaderCircle,
  Plus,
  Play,
  Search,
  Workflow,
  Zap
} from "lucide-react";
import api, { getApiError } from "../api/client";

function formatDate(value) {
  if (!value) return "Just now";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

export default function DashboardPage() {
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [startingId, setStartingId] = useState(null);
  const [runError, setRunError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    api.get("/workflows", { params: { page: 1, limit: 100 } })
      .then(({ data }) => {
        if (active) setWorkflows(data.workflows || []);
      })
      .catch((requestError) => {
        if (active) setError(getApiError(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const filtered = workflows.filter((workflow) =>
    `${workflow.name} ${workflow.description || ""}`.toLowerCase().includes(query.toLowerCase())
  );
  const publishedCount = workflows.filter((workflow) => workflow.status === "published").length;
  const draftCount = workflows.length - publishedCount;

  async function startExecution(event, workflow) {
    event.preventDefault();
    event.stopPropagation();
    if (workflow.status !== "published" || startingId) return;
    setStartingId(workflow._id);
    setRunError("");
    try {
      const { data } = await api.post("/executions", {
        workflowId: workflow._id,
        input: {}
      });
      navigate(`/executions/${data.execution.id}`);
    } catch (requestError) {
      setRunError(getApiError(requestError));
      setStartingId(null);
    }
  }

  return (
    <div className="page-content">
      <div className="page-heading">
        <div>
          <span className="eyebrow">YOUR WORKSPACE</span>
          <h1 className="page-title">Good work starts here.</h1>
          <p className="page-subtitle">Create, organize, and publish workflows for your team.</p>
        </div>
        <Link to="/workflows/new" className="button-primary"><Plus size={16} /> Create workflow</Link>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-icon stat-blue"><Workflow size={17} /></span>
          <span className="stat-label">Total workflows</span>
          <strong>{loading ? "—" : workflows.length}</strong>
          <span className="stat-note">Across this workspace</span>
        </div>
        <div className="stat-card">
          <span className="stat-icon stat-green"><Zap size={17} /></span>
          <span className="stat-label">Published</span>
          <strong>{loading ? "—" : publishedCount}</strong>
          <span className="stat-note">Ready to run</span>
        </div>
        <div className="stat-card">
          <span className="stat-icon stat-amber"><Clock3 size={17} /></span>
          <span className="stat-label">Drafts</span>
          <strong>{loading ? "—" : draftCount}</strong>
          <span className="stat-note">In progress</span>
        </div>
      </div>

      <section className="workflow-section">
        <div className="section-heading">
          <div>
            <h2 className="section-title">Your workflows</h2>
            <p className="section-caption">A clear view of everything your team is building.</p>
          </div>
          <label className="search-field">
            <Search size={15} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search workflows" aria-label="Search workflows" />
          </label>
        </div>

        {error && <div role="alert" className="alert-error">{error}</div>}
        {runError && <div role="alert" className="alert-error mb-3">{runError}</div>}
        {loading ? (
          <div className="loading-panel"><span className="spinner" /> Loading your workflows…</div>
        ) : !error && filtered.length === 0 ? (
          <div className="empty-panel">
            <div className="empty-icon"><Workflow size={23} /></div>
            <h3>{query ? "No matching workflows" : "Your first workflow is waiting"}</h3>
            <p>{query ? "Try another search term." : "Bring a process to life with a few simple steps and a visual canvas."}</p>
            {!query && <Link to="/workflows/new" className="button-primary mt-5"><Plus size={15} /> Create your first workflow</Link>}
          </div>
        ) : (
          <div className="workflow-grid">
            {filtered.map((workflow) => (
              <article className="workflow-card" key={workflow._id}>
                <Link to={`/workflows/${workflow._id}`} className="workflow-card-main">
                  <div className="flex items-start justify-between gap-3">
                    <span className="workflow-card-icon"><Workflow size={18} /></span>
                    <span className={`status-pill ${workflow.status === "published" ? "published" : "draft"}`}>
                      <span />{workflow.status}
                    </span>
                  </div>
                  <div className="mt-5">
                    <h3 className="truncate text-sm font-semibold text-slate-800">{workflow.name}</h3>
                    <p className="mt-1 line-clamp-2 min-h-10 text-xs leading-5 text-slate-400">{workflow.description || "No description yet."}</p>
                  </div>
                  <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-[11px] text-slate-400">
                    <span>{workflow.nodes?.length || 0} steps</span>
                    <span>Updated {formatDate(workflow.updatedAt)}</span>
                  </div>
                  <ArrowUpRight size={15} className="workflow-card-arrow" />
                </Link>
                {workflow.status === "published" && (
                  <button
                    className="button-primary workflow-run-button"
                    onClick={(event) => startExecution(event, workflow)}
                    disabled={startingId !== null}
                  >
                    {startingId === workflow._id
                      ? <LoaderCircle size={14} className="animate-spin" />
                      : <Play size={13} />}
                    {startingId === workflow._id ? "Starting…" : "Run"}
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
