import { useState } from "react";
import { api } from "./api";

export function WorkspaceSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [setup, setSetup] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <main className="panel workspace-sign-in">
      <h1>{setup ? "Set up your workspace" : "Sign in to Talentor"}</h1>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const email = String(data.get("email") ?? "");
        const password = String(data.get("password") ?? "");
        setBusy(true);
        setError("");
        try {
          if (setup) {
            await api("/setup", "POST", {
              email, password, name: data.get("name"), token: data.get("token"),
            });
            setSetup(false);
          }
          await api("/login", "POST", { email, password });
          onSignedIn();
        } catch (error) {
          setError(error instanceof Error ? error.message : "The workspace could not sign you in.");
        } finally {
          setBusy(false);
        }
      }}>
        {setup && (
          <>
            <label>Name<input name="name" autoComplete="name" required /></label>
            <label>Setup token<input name="token" required type="password" autoComplete="off" /></label>
          </>
        )}
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete={setup ? "new-password" : "current-password"} minLength={setup ? 14 : 1} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Connecting…" : setup ? "Create administrator" : "Sign in"}
        </button>
      </form>
      {setup === null && (
        <button className="text-button" type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const status = await api("/setup");
            if (status.required) setSetup(true);
            else {
              setSetup(false);
              setError("The workspace is already set up. Sign in with your account.");
            }
          } catch (error) {
            setError(error instanceof Error ? error.message : "Setup status is unavailable.");
          } finally {
            setBusy(false);
          }
        }}>First-time setup</button>
      )}
    </main>
  );
}
