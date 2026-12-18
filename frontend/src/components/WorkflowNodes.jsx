import { Handle, Position } from "@xyflow/react";
import {
  CheckCircle2,
  CircleDot,
  GitBranch,
  ListTodo,
  Play,
  ShieldCheck
} from "lucide-react";

const styles = {
  start: { icon: Play, tint: "emerald", title: "Start" },
  task: { icon: ListTodo, tint: "blue", title: "Task" },
  approval: { icon: ShieldCheck, tint: "violet", title: "Approval" },
  condition: { icon: GitBranch, tint: "amber", title: "Condition" },
  end: { icon: CheckCircle2, tint: "slate", title: "End" }
};

function FlowNode({ type, data, selected }) {
  const { icon: Icon, tint, title } = styles[type] || styles.task;
  const subtitle = data?.label && data.label !== title ? data.label : {
    start: "Entry point",
    task: data?.config?.action === "none" ? "Workflow action" : data?.config?.action?.replace("_", " "),
    approval: `${data?.config?.approvers?.length || 0} approver(s)`,
    condition: `${data?.config?.rules?.length || 0} rule(s)`,
    end: data?.config?.result || "completed"
  }[type];

  return (
    <div className={`flow-node flow-node-${tint} ${selected ? "flow-node-selected" : ""}`}>
      {type !== "start" && <Handle type="target" position={Position.Left} className="flow-handle" />}
      <div className="flex items-center gap-3">
        <span className={`node-icon node-icon-${tint}`}><Icon size={16} /></span>
        <span className="min-w-0">
          <span className="block text-xs font-semibold text-slate-800">{data?.label || title}</span>
          <span className="mt-1 block max-w-36 truncate text-[10px] capitalize text-slate-400">{subtitle}</span>
        </span>
        {type === "condition" && <CircleDot size={13} className="ml-auto text-amber-500" />}
      </div>
      {type === "condition" ? (
        <>
          <span className="branch-label branch-label-true">True</span>
          <span className="branch-label branch-label-false">False</span>
          <Handle id="true" type="source" position={Position.Right} style={{ top: "38%" }} className="flow-handle branch-handle" />
          <Handle id="false" type="source" position={Position.Right} style={{ top: "72%" }} className="flow-handle branch-handle" />
        </>
      ) : type !== "end" ? (
        <Handle type="source" position={Position.Right} className="flow-handle" />
      ) : null}
    </div>
  );
}

export const StartFlowNode = (props) => <FlowNode {...props} type="start" />;
export const TaskFlowNode = (props) => <FlowNode {...props} type="task" />;
export const ApprovalFlowNode = (props) => <FlowNode {...props} type="approval" />;
export const ConditionFlowNode = (props) => <FlowNode {...props} type="condition" />;
export const EndFlowNode = (props) => <FlowNode {...props} type="end" />;

export const nodeTypes = {
  start: StartFlowNode,
  task: TaskFlowNode,
  approval: ApprovalFlowNode,
  condition: ConditionFlowNode,
  end: EndFlowNode
};
