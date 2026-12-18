import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Activity,
  ClipboardCheck,
  Bell,
  ChevronDown,
  CircleHelp,
  Command,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Plus,
  Settings2,
  Workflow
} from "lucide-react";
import { useAuth } from "../auth/AuthContext";

const navigation = [
  { label: "Overview", to: "/", icon: LayoutDashboard, end: true }
];

export default function AppLayout() {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const isEditor = location.pathname.startsWith("/workflows/");

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand-lockup">
          <span className="brand-mark"><Workflow size={19} strokeWidth={2.5} /></span>
          <span className="brand-name">flowforge<span>.</span></span>
        </NavLink>

        <div className="workspace-switcher">
          <span className="workspace-avatar">F</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-slate-800">FlowForge space</span>
            <span className="block truncate text-[11px] text-slate-400">Free workspace</span>
          </span>
          <ChevronDown size={14} className="text-slate-400" />
        </div>

        <div className="sidebar-label">Workspace</div>
        <nav className="sidebar-nav">
          {[...navigation,
            { label: "Executions", to: "/executions", icon: Activity },
            { label: "Approvals", to: "/approvals", icon: ClipboardCheck }
          ].map(({ label, to, icon: Icon, end }) => (
            <NavLink
              key={label}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link ${isActive && (!isEditor || label !== "Overview") ? "active" : ""}`}
            >
              <Icon size={17} />
              <span>{label}</span>
            </NavLink>
          ))}
          <NavLink
            to="/workflows/new"
            className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
          >
            <Plus size={17} />
            <span>New workflow</span>
          </NavLink>
        </nav>

        <div className="sidebar-label mt-8">Manage</div>
        <div className="sidebar-nav">
          <button type="button" className="nav-link" disabled title="Coming soon">
            <Activity size={17} /><span>Activity</span><span className="nav-soon">Soon</span>
          </button>
          <button type="button" className="nav-link" disabled title="Coming soon">
            <Settings2 size={17} /><span>Settings</span>
          </button>
        </div>

        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon"><CircleHelp size={16} /></div>
            <div>
              <p className="text-xs font-semibold text-slate-700">Need a hand?</p>
              <p className="mt-1 text-[11px] leading-4 text-slate-400">Explore the workflow builder.</p>
            </div>
          </div>
          <button type="button" onClick={signOut} className="profile-button">
            <span className="user-avatar">{user?.name?.slice(0, 1).toUpperCase() || "U"}</span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-xs font-semibold text-slate-700">{user?.name}</span>
              <span className="block truncate text-[11px] text-slate-400">{user?.email}</span>
            </span>
            <LogOut size={15} className="text-slate-400" />
          </button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
            <Command size={14} />
            <span>FlowForge</span>
            <span className="text-slate-300">/</span>
            <span className="truncate font-medium text-slate-600">{isEditor ? "Workflow builder" : "Workspace"}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-slate-400 sm:inline">All systems operational</span>
            <span className="status-dot" title="All systems operational" />
            <button type="button" className="icon-button" aria-label="Notifications">
              <Bell size={17} />
              <span className="notification-dot" />
            </button>
            <span className="topbar-divider" />
            <span className="user-avatar small">{user?.name?.slice(0, 1).toUpperCase() || "U"}</span>
          </div>
        </header>
        <Outlet />
      </main>
    </div>
  );
}
