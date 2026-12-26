import { useEffect, useState } from "react";
import { consumeRecoverySession, updatePassword } from "../services/authService";
import { getSession, setSelectedOrganization, setSession } from "../services/authStorage";
import { publicConfig } from "../lib/config";

function isReviewLink() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  return hash.get("type") === "magiclink" ||
    new URLSearchParams(window.location.search).get("review") === "1";
}

export default function UpdatePassword() {
  const [review] = useState(isReviewLink);
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [reviewError, setReviewError] = useState(false);

  useEffect(() => {
    if (!review) {
      if (!consumeRecoverySession() && !getSession()) {
        setMessage("Open this page from a valid password-reset link.");
      }
      return;
    }

    // A review link is an ordinary Supabase magic link. Validate the token with
    // Supabase itself before replacing a session; never trust URL claims.
    const params = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const expiresIn = Number(params.get("expires_in"));
    if (!accessToken || !refreshToken || params.get("type") !== "magiclink" ||
        !Number.isFinite(expiresIn) || expiresIn <= 0 || !publicConfig) {
      setReviewError(true);
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }

    const controller = new AbortController();
    const config = publicConfig;
    void (async () => {
      try {
        const response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
          headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Link expired");
        const user = await response.json();
        if (!user || typeof user.id !== "string" || !user.id) throw new Error("Invalid account");
        if (controller.signal.aborted) return;

        setSelectedOrganization(null);
        setSession({
          user: { id: user.id, email: typeof user.email === "string" ? user.email : undefined },
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_at: Math.floor(Date.now() / 1000) + expiresIn,
        });
        // Discard the credential fragment and sharing query before opening
        // the workspace. Vercel's preview cookie continues to authorize the visit.
        window.history.replaceState(null, "", window.location.pathname);
        window.location.replace("/");
      } catch {
        if (!controller.signal.aborted) {
          window.history.replaceState(null, "", window.location.pathname);
          setReviewError(true);
        }
      }
    })();
    return () => controller.abort();
  }, [review]);

  if (review) return <main className="auth-screen">
    <section className="auth-card">
      <h1>{reviewError ? "Access link unavailable" : "Opening your workspace…"}</h1>
      <p role={reviewError ? "alert" : "status"}>{reviewError
        ? "This link has expired or was already used. Ask for a new access link."
        : "You do not need to enter a password."}</p>
    </section>
  </main>;

  return <main style={{ maxWidth: 420, margin: "80px auto" }}>
    <h1>Update password</h1>
    <input type="password" placeholder="New password" value={password} onChange={e => setPassword(e.target.value)} />
    <button disabled={password.length < 8} onClick={() => void updatePassword(password).then(
      () => setMessage("Password updated."), e => setMessage(e.message))}>Update password</button>
    <p>{message}</p>
  </main>;
}
