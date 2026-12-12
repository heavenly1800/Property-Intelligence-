import { useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { bootstrapOrganization } from "../../services/authService";
import "./auth-screen.css";

export default function ProtectedRoute({ children }: { children: ReactNode }) {
  const { session, loading, organizations, organizationsLoading, organizationsError, refreshOrganizations } = useAuth();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  if (loading) return <main className="auth-screen"><p role="status">Restoring secure session…</p></main>;
  if (!session) return <Navigate to="/sign-in" replace />;
  if (organizationsLoading) return <main className="auth-screen"><p role="status">Loading organizations…</p></main>;
  if (organizationsError !== null) return (
    <main className="auth-screen"><section className="auth-card">
      <h1>Unable to load organizations</h1>
      <p role="alert">{organizationsError}</p>
      <button onClick={() => void refreshOrganizations().catch(() => undefined)}>Retry</button>
    </section></main>
  );
  if (organizations.length) return children;

  const createOrganization = async () => {
    setCreating(true);
    setError("");
    try {
      await bootstrapOrganization(name, slug);
      await refreshOrganizations();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to create organization.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="auth-screen"><section className="auth-card">
      <h1>Create your organization</h1>
      <p>Your first organization is isolated from every other account. You will become its owner.</p>
      <form className="auth-form" onSubmit={(event) => { event.preventDefault(); void createOrganization(); }}>
        <label className="auth-field">Organization name<input required value={name} onChange={(event) => {
          setName(event.target.value);
          setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""));
        }} /></label>
        <label className="auth-field">Organization slug<input required value={slug} onChange={(event) => setSlug(event.target.value)} /></label>
        <button disabled={creating || !name.trim() || !slug.trim()}>{creating ? "Creating…" : "Create organization"}</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section></main>
  );
}
