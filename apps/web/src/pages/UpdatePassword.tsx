import { useEffect, useRef, useState } from "react";
import { consumeRecoverySession, updatePassword } from "../services/authService";
import { getSession, setSelectedOrganization, setSession } from "../services/authStorage";
import { publicConfig } from "../lib/config";

function isReviewLink() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  return hash.get("type") === "magiclink" ||
    new URLSearchParams(window.location.search).get("review") === "1";
}

function reviewTokenHash() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token_hash");
  return token && /^[A-Za-z0-9_-]{32,160}$/.test(token) ? token : null;
}

function clearReviewLocation() {
  window.history.replaceState(null, "", window.location.pathname);
}

async function openReviewSession(accessToken: string, refreshToken: string, expiresIn: number, signal?: AbortSignal) {
  if (!publicConfig || !accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error("Invalid session");
  }

  // Validate the returned token with Supabase rather than trusting URL claims.
  const response = await fetch(`${publicConfig.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: publicConfig.supabaseAnonKey, Authorization: `Bearer ${accessToken}` },
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Invalid session");
  const user = await response.json();
  if (!user || typeof user.id !== "string" || !user.id) throw new Error("Invalid account");
  if (signal?.aborted) return;

  setSelectedOrganization(null);
  setSession({
    user: { id: user.id, email: typeof user.email === "string" ? user.email : undefined },
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  });
  clearReviewLocation();
  window.location.replace("/");
}

export default function UpdatePassword() {
  const [review] = useState(isReviewLink);
  const [hash] = useState(reviewTokenHash);
  const [initialFragment] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [opening, setOpening] = useState(false);
  const redeeming = useRef(false);

  useEffect(() => {
    if (!review) {
      if (!consumeRecoverySession() && !getSession()) {
        setMessage("Open this page from a valid password-reset link.");
      }
      return;
    }

    // A fresh review link directs to this page, not to Supabase's GET /verify.
    // Never redeem its token on page load: message previews and link scanners
    // may fetch or even render this page before its intended recipient.
    if (hash) return;

    // Retain the legacy magic-link flow, but distinguish missing credentials
    // from an expired or already-used token.
    const params = new URLSearchParams(initialFragment);
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const expiresIn = Number(params.get("expires_in"));
    if (!accessToken || !refreshToken || params.get("type") !== "magiclink" ||
        !Number.isFinite(expiresIn) || expiresIn <= 0 || !publicConfig) {
      setReviewError(params.get("error_code")
        ? "This link has expired or was already used. Ask for a new access link."
        : "The sign-in information is missing. Copy the full access link into your usual browser.");
      clearReviewLocation();
      return;
    }
    const controller = new AbortController();
    void openReviewSession(accessToken, refreshToken, expiresIn, controller.signal).catch(() => {
      if (!controller.signal.aborted) {
        clearReviewLocation();
        setReviewError("We couldn't verify this sign-in. Ask for a new access link.");
      }
    });
    return () => controller.abort();
  }, [review, hash, initialFragment]);

  async function redeemReviewLink() {
    if (redeeming.current || !hash || !publicConfig) return;
    redeeming.current = true;
    setOpening(true);

    // The passwordless credential is in the URL fragment, not the request URL
    // or server logs. Only a deliberate button click exchanges it via POST.
    clearReviewLocation();
    try {
      const response = await fetch(`${publicConfig.supabaseUrl}/auth/v1/verify`, {
        method: "POST",
        headers: { apikey: publicConfig.supabaseAnonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ token_hash: hash, type: "email" }),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        setReviewError("This link has expired or was already used. Ask for a new access link.");
        return;
      }
      const data = await response.json();
      if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
        throw new Error("Invalid session");
      }
      await openReviewSession(data.access_token, data.refresh_token, Number(data.expires_in));
    } catch {
      setReviewError("We couldn't complete this sign-in. Ask for a new access link.");
    } finally {
      setOpening(false);
    }
  }

  if (review) return <main className="auth-screen">
    <section className="auth-card">
      <h1>{reviewError ? "Access link unavailable" : hash && !opening ? "Your private workspace is ready" : "Opening your workspace…"}</h1>
      <p role={reviewError ? "alert" : "status"}>{reviewError || (hash && !opening
        ? "Press the button below to open your workspace. No password required."
        : "You do not need to enter a password.")}</p>
      {hash && !reviewError && <button type="button" disabled={opening} onClick={() => void redeemReviewLink()}>
        {opening ? "Opening…" : "Open workspace"}
      </button>}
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
