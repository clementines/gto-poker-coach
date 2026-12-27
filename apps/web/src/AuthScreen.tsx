import { useState, type FormEvent } from "react";
import {
  confirmSignUp,
  missingCognitoConfig,
  resendConfirmation,
  signIn,
  signUp,
  type CognitoSession,
} from "./auth";

type AuthMode = "signin" | "signup" | "confirm";

export function AuthScreen({ onSignedIn }: { onSignedIn: (session: CognitoSession) => void }) {
  const missing = missingCognitoConfig();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (missing.length) return;
    if (mode === "signup") {
      void run(async () => {
        if (password !== confirmPassword) {
          throw new Error("Passwords do not match");
        }
        const result = await signUp(email.trim(), password);
        if (result.confirmed) {
          const session = await signIn(email.trim(), password);
          onSignedIn(session);
          return;
        }
        setMode("confirm");
        setNotice("Check your email for a confirmation code.");
      });
      return;
    }
    if (mode === "confirm") {
      void run(async () => {
        await confirmSignUp(email.trim(), code.trim());
        const session = await signIn(email.trim(), password);
        onSignedIn(session);
      });
      return;
    }
    void run(async () => {
      try {
        const session = await signIn(email.trim(), password);
        onSignedIn(session);
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (/not confirmed/i.test(message) || /UserNotConfirmedException/.test(message)) {
          setMode("confirm");
          setNotice("Confirm your email before signing in.");
          return;
        }
        throw err;
      }
    });
  }

  return (
    <div className="app auth-app">
      <header>
        <div>
          <p className="eyebrow">Heads-up No-Limit Hold'em</p>
          <h1>GTO Coach</h1>
        </div>
        <p className="lede">Sign in with email and password to play. Cognito Lite handles account signup and login.</p>
      </header>

      <section className="auth-card">
        <div className="auth-tabs">
          <button type="button" className={mode === "signin" ? "active" : ""} onClick={() => setMode("signin")}>
            Sign in
          </button>
          <button type="button" className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>
            Sign up
          </button>
        </div>

        {missing.length ? (
          <p className="error">
            Cognito is not configured. Missing {missing.join(", ")}. Add those Vite env values, then rebuild the web app.
          </p>
        ) : null}

        <form className="auth-form" onSubmit={onSubmit}>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={busy || missing.length > 0}
            />
          </label>
          {mode !== "confirm" ? (
            <label>
              Password
              <input
                type="password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={busy || missing.length > 0}
              />
            </label>
          ) : null}
          {mode === "signup" ? (
            <label>
              Confirm password
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                disabled={busy || missing.length > 0}
              />
            </label>
          ) : null}
          {mode === "confirm" ? (
            <label>
              Confirmation code
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                required
                disabled={busy || missing.length > 0}
              />
            </label>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          {notice ? <p className="hint">{notice}</p> : null}
          <button disabled={busy || missing.length > 0} type="submit">
            {mode === "signup" ? "Create account" : mode === "confirm" ? "Confirm email" : "Sign in"}
          </button>
        </form>

        {mode === "confirm" ? (
          <button
            type="button"
            disabled={busy || missing.length > 0 || !email}
            onClick={() =>
              void run(async () => {
                await resendConfirmation(email.trim());
                setNotice("A new confirmation code was sent.");
              })
            }
          >
            Resend code
          </button>
        ) : null}
      </section>
    </div>
  );
}
