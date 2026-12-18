import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import AppLayout from "./components/AppLayout";
import AuthPage from "./pages/AuthPage";
import DashboardPage from "./pages/DashboardPage";

const WorkflowEditorPage = lazy(() => import("./pages/WorkflowEditorPage"));
const ExecutionHistoryPage = lazy(() => import("./pages/ExecutionHistoryPage"));
const ExecutionDetailPage = lazy(() => import("./pages/ExecutionDetailPage"));
const PendingApprovalsPage = lazy(() => import("./pages/PendingApprovalsPage"));

function PageLoader() {
  return <div className="loading-panel"><span className="spinner" /> Loading page…</div>;
}

function ProtectedLayout() {
  const { token, loading } = useAuth();

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-canvas">
        <div className="flex items-center gap-3 text-sm font-medium text-slate-500">
          <span className="spinner" />
          Restoring your session…
        </div>
      </div>
    );
  }

  return token ? <AppLayout /> : <Navigate to="/login" replace />;
}

export default function App() {
  const { token } = useAuth();

  return (
    <Routes>
      <Route
        path="/login"
        element={token ? <Navigate to="/" replace /> : <AuthPage mode="login" />}
      />
      <Route
        path="/register"
        element={token ? <Navigate to="/" replace /> : <AuthPage mode="register" />}
      />
      <Route element={<ProtectedLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route
          path="/executions"
          element={<Suspense fallback={<PageLoader />}><ExecutionHistoryPage /></Suspense>}
        />
        <Route
          path="/executions/:id"
          element={<Suspense fallback={<PageLoader />}><ExecutionDetailPage /></Suspense>}
        />
        <Route
          path="/approvals"
          element={<Suspense fallback={<PageLoader />}><PendingApprovalsPage /></Suspense>}
        />
        <Route
          path="/workflows/new"
          element={<Suspense fallback={<div className="loading-panel"><span className="spinner" /> Loading editor…</div>}><WorkflowEditorPage /></Suspense>}
        />
        <Route
          path="/workflows/:id"
          element={<Suspense fallback={<div className="loading-panel"><span className="spinner" /> Loading editor…</div>}><WorkflowEditorPage /></Suspense>}
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
