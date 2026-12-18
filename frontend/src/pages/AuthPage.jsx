import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, GitBranch, Workflow } from "lucide-react";
import api, { getApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";

export default function AuthPage({ mode }) {
  const isRegister = mode === "register";
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    if (isRegister && form.name.trim().length < 2) {
      setError("Name must contain at least 2 characters.");
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (form.password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await api.post(`/auth/${isRegister ? "register" : "login"}`, {
        ...(isRegister ? { name: form.name.trim() } : {}),
        email: form.email.trim(),
        password: form.password
      });
      signIn(data);
      navigate("/", { replace: true });
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-story">
        <Link to="/login" className="brand-lockup auth-brand">
          <span className="brand-mark"><Workflow size={19} strokeWidth={2.5} /></span>
          <span className="brand-name">flowforge<span>.</span></span>
        </Link>
        <div className="auth-story-content">
          <span className="auth-overline"><span className="auth-overline-dot" /> WORKFLOWS, IN FLOW</span>
          <h1>Make work move<br /><span>beautifully.</span></h1>
          <p>Design clear, connected workflows that help your team do its best work — without the busywork.</p>
          <div className="auth-preview">
            <div className="preview-head">
              <span className="preview-dot" /><span className="preview-dot" /><span className="preview-dot" />
              <span className="ml-2 text-[10px] font-medium text-slate-500">Vendor onboarding</span>
            </div>
            <div className="preview-flow">
              <div className="preview-node green"><GitBranch size={13} /></div><span className="preview-line" />
              <div className="preview-node blue"><Workflow size={13} /></div><span className="preview-line" />
              <div className="preview-node violet"><span className="text-[9px] font-bold">✓</span></div>
            </div>
            <div className="preview-caption"><span>Request received</span><span>Review details</span><span>Approval</span></div>
          </div>
        </div>
        <div className="auth-footnote">Simple by design. Powerful by nature.</div>
      </section>

      <section className="auth-form-side">
        <div className="auth-form-wrap">
          <div className="auth-mobile-brand brand-lockup">
            <span className="brand-mark"><Workflow size={19} /></span><span className="brand-name">flowforge<span>.</span></span>
          </div>
          <div className="mb-8">
            <span className="eyebrow">{isRegister ? "GET STARTED" : "WELCOME BACK"}</span>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">{isRegister ? "Create your account" : "Sign in to FlowForge"}</h2>
            <p className="mt-2 text-sm text-slate-500">{isRegister ? "Start building better workflows today." : "Your workflows are right where you left them."}</p>
          </div>
          {error && <div role="alert" className="alert-error mb-5">{error}</div>}
          <form onSubmit={handleSubmit} className="space-y-5">
            {isRegister && (
              <label className="block">
                <span className="form-label">Full name</span>
                <input className="form-input" autoComplete="name" value={form.name} onChange={update("name")} placeholder="Alex Morgan" required />
              </label>
            )}
            <label className="block">
              <span className="form-label">Email address</span>
              <input className="form-input" type="email" autoComplete="email" value={form.email} onChange={update("email")} placeholder="you@company.com" required />
            </label>
            <label className="block">
              <span className="form-label">Password</span>
              <input className="form-input" type="password" autoComplete={isRegister ? "new-password" : "current-password"} minLength={8} value={form.password} onChange={update("password")} placeholder="At least 8 characters" required />
            </label>
            <button className="button-primary auth-submit" type="submit" disabled={submitting}>
              {submitting ? <span className="spinner spinner-light" /> : <>{isRegister ? "Create account" : "Sign in"}<ArrowRight size={16} /></>}
            </button>
          </form>
          <p className="mt-7 text-center text-sm text-slate-500">
            {isRegister ? "Already have an account?" : "New to FlowForge?"}{" "}
            <Link className="font-semibold text-blue-700 hover:text-blue-800" to={isRegister ? "/login" : "/register"}>
              {isRegister ? "Sign in" : "Create an account"}
            </Link>
          </p>
          <p className="mt-10 text-center text-[11px] leading-5 text-slate-400">
            By continuing, you agree to use FlowForge responsibly and keep your account credentials secure.
          </p>
        </div>
      </section>
    </main>
  );
}
