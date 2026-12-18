import { Plus, Trash2 } from "lucide-react";

const fieldClass = "form-input";
const labelClass = "form-label";

function TextField({ label, value, onChange, placeholder, type = "text", maxLength, min, max, step, help }) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        className={fieldClass}
        type={type}
        value={value ?? ""}
        placeholder={placeholder}
        maxLength={maxLength}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(event.target.value)}
      />
      {help && <span className="field-help">{help}</span>}
    </label>
  );
}

export default function NodeInspector({ node, onChange, onDelete, currentUserId, readOnly }) {
  if (!node) {
    return (
      <div className="inspector-empty">
        <div className="inspector-empty-icon"><Plus size={19} /></div>
        <p className="text-sm font-semibold text-slate-700">Select a node</p>
        <p className="mt-1 text-xs leading-5 text-slate-400">Choose a step on the canvas to view and edit its settings.</p>
      </div>
    );
  }

  const config = node.data.config || {};
  const patch = (key, value) => onChange({ ...config, [key]: value });
  const title = node.data.label || node.type;

  if (readOnly) {
    return (
      <section className="inspector">
        <div className="inspector-heading">
          <div>
            <span className="eyebrow">Published snapshot</span>
            <h2 className="mt-1 text-sm font-semibold capitalize text-slate-800">{title}</h2>
          </div>
        </div>
        <p className="px-4 text-xs leading-5 text-slate-400">This version is immutable. Create a new draft to make changes.</p>
      </section>
    );
  }

  return (
    <section className="inspector">
      <div className="inspector-heading">
        <div>
          <span className="eyebrow">Node settings</span>
          <h2 className="mt-1 text-sm font-semibold capitalize text-slate-800">{node.type}</h2>
        </div>
        {node.type !== "start" && (
          <button className="icon-button danger-hover" onClick={onDelete} title="Delete node" aria-label="Delete node">
            <Trash2 size={16} />
          </button>
        )}
      </div>

      <div className="inspector-fields">
        <TextField
          label="Node label"
          value={title}
          maxLength={100}
          onChange={(value) => onChange(config, value)}
        />

        {node.type === "task" && (
          <>
            <label className="block">
              <span className={labelClass}>Action</span>
              <select className={fieldClass} value={config.action || "none"} onChange={(event) => patch("action", event.target.value)}>
                <option value="none">No action</option>
                <option value="assign">Assign to a user</option>
                <option value="update_status">Update status</option>
              </select>
            </label>
            {config.action === "assign" && (
              <TextField label="Assignee user ID" value={config.assignee} placeholder="MongoDB user ID" onChange={(value) => patch("assignee", value)} />
            )}
            {config.action === "update_status" && (
              <TextField label="New status" value={config.statusValue} maxLength={100} placeholder="e.g. ready for review" onChange={(value) => patch("statusValue", value)} />
            )}
            <label className="block">
              <span className={labelClass}>Instructions</span>
              <textarea className={`${fieldClass} min-h-20 resize-y`} maxLength={500} value={config.instructions || ""} placeholder="Add helpful context for this task…" onChange={(event) => patch("instructions", event.target.value)} />
            </label>
            <TextField label="Due in hours" type="number" min={1} max={8760} step={1} value={config.dueInHours} placeholder="Optional" onChange={(value) => patch("dueInHours", value)} />
          </>
        )}

        {node.type === "approval" && (
          <>
            <label className="block">
              <span className={labelClass}>Decision rule</span>
              <select className={fieldClass} value={config.decision || "all"} onChange={(event) => patch("decision", event.target.value)}>
                <option value="all">Everyone must approve</option>
                <option value="any">Any one can approve</option>
              </select>
            </label>
            <label className="block">
              <span className={labelClass}>Required approver IDs</span>
              <textarea
                className={`${fieldClass} min-h-24 resize-y`}
                value={(config.approvers || []).join(", ")}
                placeholder="Paste user IDs, separated by commas"
                onChange={(event) => patch("approvers", event.target.value.split(",").map((id) => id.trim()).filter(Boolean))}
              />
              <span className="field-help">Your user ID: {currentUserId || "unavailable"}</span>
            </label>
          </>
        )}

        {node.type === "condition" && (
          <>
            <label className="block">
              <span className={labelClass}>Match rules</span>
              <select className={fieldClass} value={config.match || "all"} onChange={(event) => patch("match", event.target.value)}>
                <option value="all">All rules (AND)</option>
                <option value="any">Any rule (OR)</option>
              </select>
            </label>
            <div className="space-y-3">
              {(config.rules || []).map((rule, index) => (
                <div className="condition-rule" key={`rule-${index}`}>
                  <div className="flex items-center justify-between">
                    <span className={labelClass}>Rule {index + 1}</span>
                    <button
                      type="button"
                      className="text-xs font-medium text-slate-400 hover:text-rose-600"
                      onClick={() => patch("rules", config.rules.filter((_, ruleIndex) => ruleIndex !== index))}
                      disabled={config.rules.length <= 1}
                    >
                      Remove
                    </button>
                  </div>
                  <input className={fieldClass} value={rule.field || ""} placeholder="Context path (e.g. request.total)" onChange={(event) => patch("rules", config.rules.map((entry, ruleIndex) => ruleIndex === index ? { ...entry, field: event.target.value } : entry))} />
                  <select className={fieldClass} value={rule.operator || "equals"} onChange={(event) => patch("rules", config.rules.map((entry, ruleIndex) => ruleIndex === index ? { ...entry, operator: event.target.value } : entry))}>
                    <option value="equals">Equals</option>
                    <option value="notEquals">Does not equal</option>
                    <option value="greaterThan">Greater than</option>
                    <option value="lessThan">Less than</option>
                    <option value="contains">Contains</option>
                    <option value="isEmpty">Is empty</option>
                    <option value="isNotEmpty">Is not empty</option>
                  </select>
                  {!["isEmpty", "isNotEmpty"].includes(rule.operator) && (
                    <>
                      <select
                        className={fieldClass}
                        value={typeof rule.value}
                        aria-label={`Rule ${index + 1} value type`}
                        onChange={(event) => {
                          const type = event.target.value;
                          const value = type === "number" ? 0 : type === "boolean" ? false : "";
                          patch("rules", config.rules.map((entry, ruleIndex) => ruleIndex === index ? { ...entry, value } : entry));
                        }}
                      >
                        <option value="string">Text</option>
                        <option value="number">Number</option>
                        <option value="boolean">Boolean</option>
                      </select>
                      {typeof rule.value === "boolean" ? (
                        <select
                          className={fieldClass}
                          value={String(rule.value)}
                          onChange={(event) => patch("rules", config.rules.map((entry, ruleIndex) => ruleIndex === index ? { ...entry, value: event.target.value === "true" } : entry))}
                        >
                          <option value="true">True</option>
                          <option value="false">False</option>
                        </select>
                      ) : (
                        <input
                          className={fieldClass}
                          type={typeof rule.value === "number" ? "number" : "text"}
                          value={rule.value ?? ""}
                          placeholder="Compare against"
                          onChange={(event) => {
                            const value = typeof rule.value === "number"
                              ? Number(event.target.value || 0)
                              : event.target.value;
                            patch("rules", config.rules.map((entry, ruleIndex) => ruleIndex === index ? { ...entry, value } : entry));
                          }}
                        />
                      )}
                    </>
                  )}
                </div>
              ))}
              <button
                type="button"
                className="button-secondary w-full justify-center"
                disabled={(config.rules || []).length >= 10}
                onClick={() => patch("rules", [...(config.rules || []), { field: "", operator: "equals", value: "" }])}
              >
                <Plus size={14} /> Add rule
              </button>
            </div>
          </>
        )}

        {node.type === "end" && (
          <>
            <label className="block">
              <span className={labelClass}>Final result</span>
              <select className={fieldClass} value={config.result || "completed"} onChange={(event) => patch("result", event.target.value)}>
                <option value="completed">Completed</option>
                <option value="success">Success</option>
                <option value="failure">Failure</option>
              </select>
            </label>
            <label className="block">
              <span className={labelClass}>Completion message</span>
              <textarea className={`${fieldClass} min-h-20 resize-y`} maxLength={500} value={config.message || ""} placeholder="Optional message…" onChange={(event) => patch("message", event.target.value)} />
            </label>
          </>
        )}
      </div>
    </section>
  );
}
