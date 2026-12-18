import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  Controls,
  MiniMap,
  ReactFlow
} from "@xyflow/react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleCheck,
  GitBranch,
  ListTodo,
  LoaderCircle,
  Play,
  Save,
  ShieldCheck,
  Workflow
} from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import api, { getApiError } from "../api/client";
import NodeInspector from "../components/NodeInspector";
import { nodeTypes } from "../components/WorkflowNodes";

const defaultGraph = () => ({
  nodes: [
    { id: "start", type: "start", position: { x: 90, y: 180 }, data: { label: "Start", config: {} } },
    { id: "end", type: "end", position: { x: 610, y: 180 }, data: { label: "End", config: { result: "completed", message: "" } } }
  ],
  edges: [{ id: "edge-start-end", source: "start", target: "end", type: "smoothstep" }]
});

const nodeCatalog = [
  { type: "start", label: "Start", description: "Begin the workflow", icon: Play, color: "green" },
  { type: "task", label: "Task", description: "Do a piece of work", icon: ListTodo, color: "blue" },
  { type: "approval", label: "Approval", description: "Request a decision", icon: ShieldCheck, color: "violet" },
  { type: "condition", label: "Condition", description: "Branch on a rule", icon: GitBranch, color: "amber" },
  { type: "end", label: "End", description: "Finish the flow", icon: CircleCheck, color: "slate" }
];

function makeNode(type, userId, count) {
  const id = `${type}-${crypto.randomUUID()}`;
  const defaults = {
    task: { label: `Task ${count}`, config: { action: "none", instructions: "" } },
    approval: { label: `Approval ${count}`, config: { approvers: userId ? [userId] : [], decision: "all" } },
    condition: { label: `Condition ${count}`, config: { match: "all", rules: [{ field: "", operator: "equals", value: "" }] } },
    end: { label: `End ${count}`, config: { result: "completed", message: "" } }
  }[type];
  return {
    id,
    type,
    position: { x: 300 + Math.random() * 140, y: 100 + Math.random() * 240 },
    data: defaults
  };
}

function hydrateWorkflow(workflow) {
  return {
    nodes: (workflow.nodes || []).map((node) => ({
      id: node.id,
      type: node.type,
      position: node.position || { x: 0, y: 0 },
      data: { label: node.label, config: node.config || {} }
    })),
    edges: (workflow.edges || []).map((edge) => ({
      ...edge,
      type: "smoothstep",
      sourceHandle: edge.branch === true ? "true" : edge.branch === false ? "false" : undefined,
      label: edge.branch === true ? "True" : edge.branch === false ? "False" : edge.label
    }))
  };
}

function serializeGraph(nodes, edges) {
  return {
    nodes: nodes.map((node) => {
      const config = { ...(node.data.config || {}) };
      if (node.type === "task") {
        if (config.action !== "assign") delete config.assignee;
        if (config.action !== "update_status") delete config.statusValue;
        if (config.dueInHours === "" || config.dueInHours === undefined) delete config.dueInHours;
        else config.dueInHours = Number(config.dueInHours);
      }
      return {
        id: node.id,
        type: node.type,
        label: node.data.label.trim(),
        position: { x: node.position.x, y: node.position.y },
        config
      };
    }),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.branch === undefined ? {} : { branch: edge.branch }),
      ...(edge.label && !["True", "False"].includes(edge.label) ? { label: edge.label } : {})
    }))
  };
}

function validateGraph(name, nodes, edges, publishing) {
  const graph = serializeGraph(nodes, edges);
  if (name.trim().length < 2) return "Workflow name must contain at least 2 characters.";
  if (graph.nodes.some((node) => !node.label || node.label.length > 100)) return "Every node needs a label of 1–100 characters.";
  if (nodes.length > 500 || edges.length > 1000) return "This workflow exceeds the supported graph size.";
  for (const node of graph.nodes) {
    if (node.type === "task" && node.config.action === "assign" && !/^[a-f\d]{24}$/i.test(node.config.assignee || "")) {
      return `Task "${node.label}" needs a valid MongoDB user ID for its assignee.`;
    }
    if (node.type === "task" && node.config.action === "update_status" && !node.config.statusValue?.trim()) {
      return `Task "${node.label}" needs a status value.`;
    }
    if (node.type === "task" && node.config.dueInHours !== undefined && node.config.dueInHours !== "") {
      const dueInHours = Number(node.config.dueInHours);
      if (!Number.isInteger(dueInHours) || dueInHours < 1 || dueInHours > 8760) {
        return `Task "${node.label}" due time must be a whole number from 1 to 8760 hours.`;
      }
    }
    if (node.type === "approval" && (!node.config.approvers?.length || node.config.approvers.some((id) => !/^[a-f\d]{24}$/i.test(id)))) {
      return `Approval "${node.label}" needs one or more valid user IDs.`;
    }
    if (node.type === "condition" && (!node.config.rules?.length || node.config.rules.some((rule) => !rule.field.trim()))) {
      return `Condition "${node.label}" needs a field path for every rule.`;
    }
  }
  if (!publishing) return "";
  const starts = nodes.filter((node) => node.type === "start");
  if (starts.length !== 1) return "A publishable workflow must contain exactly one Start node.";
  if (!nodes.some((node) => node.type === "end")) return "Add at least one End node before publishing.";
  for (const node of nodes) {
    const outgoing = edges.filter((edge) => edge.source === node.id);
    if (node.type === "start" && outgoing.length !== 1) return "Start must have exactly one outgoing connection.";
    if (["task", "approval"].includes(node.type) && outgoing.length !== 1) return `${node.data.label} must have exactly one outgoing connection.`;
    if (node.type === "condition" && (outgoing.length !== 2 || !outgoing.some((edge) => edge.branch === true) || !outgoing.some((edge) => edge.branch === false))) {
      return `${node.data.label} needs one True and one False connection.`;
    }
  }
  const known = new Set(nodes.map((node) => node.id));
  if (edges.some((edge) => !known.has(edge.source) || !known.has(edge.target))) return "Every connection must point to an existing node.";
  return "";
}

export default function WorkflowEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [name, setName] = useState("Untitled workflow");
  const [description, setDescription] = useState("");
  const [nodes, setNodes] = useState(() => defaultGraph().nodes);
  const [edges, setEdges] = useState(() => defaultGraph().edges);
  const [selectedId, setSelectedId] = useState(null);
  const [workflow, setWorkflow] = useState(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPalette, setShowPalette] = useState(false);

  useEffect(() => {
    if (!id) {
      const initial = defaultGraph();
      setNodes(initial.nodes);
      setEdges(initial.edges);
      setWorkflow(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    api.get(`/workflows/${id}`)
      .then(({ data }) => {
        if (!active) return;
        const loaded = data.workflow;
        const graph = hydrateWorkflow(loaded);
        setWorkflow(loaded);
        setName(loaded.name);
        setDescription(loaded.description || "");
        setNodes(graph.nodes);
        setEdges(graph.edges);
      })
      .catch((requestError) => {
        if (active) setError(getApiError(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [id]);

  const readOnly = workflow?.status === "published";
  const selectedNode = nodes.find((node) => node.id === selectedId) || null;
  const stats = useMemo(() => ({
    nodes: nodes.length,
    connections: edges.length
  }), [nodes.length, edges.length]);

  const onNodesChange = useCallback((changes) => {
    setNodes((current) => applyNodeChanges(changes, current));
    const removed = changes.filter((change) => change.type === "remove").map((change) => change.id);
    if (removed.length) {
      setEdges((current) => current.filter((edge) => !removed.includes(edge.source) && !removed.includes(edge.target)));
      setSelectedId((current) => removed.includes(current) ? null : current);
    }
  }, []);

  const onEdgesChange = useCallback((changes) => {
    setEdges((current) => applyEdgeChanges(changes, current));
  }, []);

  function onConnect(connection) {
    const source = nodes.find((node) => node.id === connection.source);
    const target = nodes.find((node) => node.id === connection.target);
    if (!source || !target || source.type === "end" || target.type === "start" || source.id === target.id) return;
    const branch = source.type === "condition"
      ? connection.sourceHandle === "true" ? true : connection.sourceHandle === "false" ? false : undefined
      : undefined;
    if (source.type === "condition" && branch === undefined) return;
    if (edges.some((edge) => edge.source === source.id && (
      source.type === "condition" ? edge.branch === branch : true
    ))) return;
    setEdges((current) => addEdge({
      ...connection,
      id: `edge-${crypto.randomUUID()}`,
      type: "smoothstep",
      ...(branch === undefined ? {} : { branch, label: branch ? "True" : "False" })
    }, current));
  }

  function addNode(type) {
    if (type === "start" && nodes.some((node) => node.type === "start")) return;
    const node = type === "start"
      ? { id: `start-${crypto.randomUUID()}`, type, position: { x: 100, y: 100 }, data: { label: "Start", config: {} } }
      : makeNode(type, user?.id, nodes.filter((entry) => entry.type === type).length + 1);
    setNodes((current) => [...current, node]);
    setSelectedId(node.id);
    setShowPalette(false);
  }

  function updateSelectedNode(config, label) {
    setNodes((current) => current.map((node) => node.id === selectedId
      ? { ...node, data: { ...node.data, config, ...(label === undefined ? {} : { label }) } }
      : node
    ));
  }

  async function saveDraft() {
    setError("");
    setNotice("");
    const validation = validateGraph(name, nodes, edges, false);
    if (validation) {
      setError(validation);
      return null;
    }
    setSaving(true);
    try {
      const body = { name: name.trim(), description: description.trim(), ...serializeGraph(nodes, edges) };
      const response = workflow
        ? await api.put(`/workflows/${workflow._id}`, body)
        : await api.post("/workflows", body);
      const saved = response.data.workflow;
      setWorkflow(saved);
      setNotice("Draft saved successfully.");
      if (!id) navigate(`/workflows/${saved._id}`, { replace: true });
      return saved;
    } catch (requestError) {
      setError(getApiError(requestError));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function publishWorkflow() {
    setError("");
    setNotice("");
    const validation = validateGraph(name, nodes, edges, true);
    if (validation) {
      setError(validation);
      return;
    }
    setPublishing(true);
    try {
      let saved = workflow;
      const body = { name: name.trim(), description: description.trim(), ...serializeGraph(nodes, edges) };
      if (saved) {
        const response = await api.put(`/workflows/${saved._id}`, body);
        saved = response.data.workflow;
        setWorkflow(saved);
      } else {
        const response = await api.post("/workflows", body);
        saved = response.data.workflow;
        setWorkflow(saved);
      }
      const { data } = await api.patch(`/workflows/${saved._id}/publish`);
      setWorkflow(data.workflow);
      setNotice("Workflow published. This version is now immutable.");
      navigate(`/workflows/${data.workflow._id}`, { replace: true });
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setPublishing(false);
    }
  }

  function onEditorKeyDown(event) {
    if (readOnly || !["Backspace", "Delete"].includes(event.key)) return;
    const target = event.target;
    if (target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
    if (!selectedId || nodes.find((node) => node.id === selectedId)?.type === "start") return;
    event.preventDefault();
    setNodes((current) => current.filter((node) => node.id !== selectedId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedId && edge.target !== selectedId));
    setSelectedId(null);
  }

  if (loading) {
    return <div className="loading-panel editor-loading"><span className="spinner" /> Loading workflow…</div>;
  }

  if (id && !workflow) {
    return (
      <div className="page-content">
        <Link to="/" className="back-link"><ArrowLeft size={14} /> Workflows</Link>
        <div className="alert-error mt-5" role="alert">{error || "Workflow could not be loaded."}</div>
      </div>
    );
  }

  return (
    <div className="editor-page" onKeyDown={onEditorKeyDown}>
      <div className="editor-toolbar">
        <div className="min-w-0 flex-1">
          <Link to="/" className="back-link"><ArrowLeft size={14} /> Workflows</Link>
          <div className="mt-1 flex min-w-0 items-center gap-2">
            <input className="workflow-title-input" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} disabled={readOnly} aria-label="Workflow name" />
            <span className={`status-pill ${workflow?.status === "published" ? "published" : "draft"}`}><span />{workflow?.status || "draft"}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden text-[11px] text-slate-400 md:inline">{stats.nodes} nodes · {stats.connections} connections</span>
          {!readOnly && (
            <>
              <button className="button-secondary" onClick={saveDraft} disabled={saving || publishing}>
                {saving ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
                <span className="hidden sm:inline">{saving ? "Saving…" : "Save draft"}</span>
              </button>
              <button className="button-primary" onClick={publishWorkflow} disabled={saving || publishing}>
                {publishing ? <LoaderCircle size={15} className="animate-spin" /> : <Play size={14} />}
                {publishing ? "Publishing…" : "Publish"}
              </button>
            </>
          )}
          {readOnly && <span className="readonly-note"><Check size={14} /> Published snapshot</span>}
        </div>
      </div>

      <div className="editor-meta">
        <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add a short description for your workflow…" maxLength={1000} disabled={readOnly} aria-label="Workflow description" />
        <div className="meta-save"><span className="saved-check"><Check size={12} /></span>{workflow ? `Version ${workflow.version || 1}` : "Not saved yet"}</div>
      </div>

      {(error || notice) && (
        <div className={`editor-message ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>
          {error || notice}
          <button type="button" onClick={() => { setError(""); setNotice(""); }} aria-label="Dismiss message">×</button>
        </div>
      )}

      <div className="editor-workspace">
        <aside className="tool-rail">
          <div className="tool-rail-head">
            <span className="eyebrow">BUILD</span>
            {!readOnly && <button className="icon-button small-icon" onClick={() => setShowPalette((open) => !open)} aria-label="Toggle node palette"><ChevronDown size={15} className={showPalette ? "rotate-180" : ""} /></button>}
          </div>
          {showPalette && !readOnly && (
            <div className="palette-list">
              {nodeCatalog.map(({ type, label, description: detail, icon: Icon, color }) => (
                <button key={type} className="palette-item" onClick={() => addNode(type)} disabled={type === "start" && nodes.some((node) => node.type === "start")}>
                  <span className={`palette-icon palette-${color}`}><Icon size={15} /></span>
                  <span className="min-w-0 text-left"><span className="block text-xs font-semibold text-slate-700">{label}</span><span className="mt-0.5 block text-[10px] text-slate-400">{detail}</span></span>
                </button>
              ))}
            </div>
          )}
          {!showPalette && (
            <div className="tool-rail-tip">
              <Workflow size={17} className="text-blue-500" />
              <span>{readOnly ? "This published version cannot be edited." : "Add a step, then drag between handles to connect."}</span>
            </div>
          )}
          <div className="tool-rail-footer">
            <span className="eyebrow">CANVAS</span>
            <span className="canvas-count">{nodes.length} steps</span>
          </div>
        </aside>

        <section className="flow-canvas" aria-label="Workflow canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={readOnly ? undefined : onNodesChange}
            onEdgesChange={readOnly ? undefined : onEdgesChange}
            onConnect={readOnly ? undefined : onConnect}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            elementsSelectable
            deleteKeyCode={null}
            fitView
            fitViewOptions={{ padding: 0.25 }}
            minZoom={0.25}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#dce3ee" gap={22} size={1} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(node) => ({
              start: "#34d399",
              task: "#60a5fa",
              approval: "#a78bfa",
              condition: "#fbbf24",
              end: "#94a3b8"
            }[node.type] || "#94a3b8")} />
          </ReactFlow>
          {!readOnly && (
            <button type="button" className="canvas-add-button" onClick={() => setShowPalette(true)}>
              <span className="canvas-add-icon">+</span> Add a step
            </button>
          )}
          <div className="canvas-legend"><span /><span>Drag to pan · Scroll to zoom</span></div>
        </section>

        <aside className="inspector-panel">
          <div className="inspector-top">
            <span className="eyebrow">CONFIGURATION</span>
            {selectedNode && !readOnly && <span className="selection-indicator"><span /> Selected</span>}
          </div>
          <NodeInspector
            node={selectedNode}
            currentUserId={user?.id}
            readOnly={readOnly}
            onChange={updateSelectedNode}
            onDelete={() => {
              if (!selectedId || selectedNode?.type === "start") return;
              setNodes((current) => current.filter((node) => node.id !== selectedId));
              setEdges((current) => current.filter((edge) => edge.source !== selectedId && edge.target !== selectedId));
              setSelectedId(null);
            }}
          />
          {!readOnly && (
            <div className="publish-hint">
              <span className="hint-icon"><Check size={14} /></span>
              <span>Drafts can be edited. Publishing validates and locks this workflow version.</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
