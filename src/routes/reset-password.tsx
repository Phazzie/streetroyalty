import { useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StudioShell } from "@/components/studio/shell";
import { authClient } from "@/lib/auth/client";
import { createSingleFlight } from "@/lib/ui/single-flight";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/reset-password")({
  head: () => ({ meta: [{ title: pageTitle("Reset password") }] }),
  validateSearch: (search: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(typeof search.token === "string" && search.token ? { token: search.token } : {}),
    ...(typeof search.error === "string" && search.error ? { error: search.error } : {}),
  }),
  component: ResetPasswordPage,
});

/** Where the link in a reset email lands. The link carries a one-hour token. */
function ResetPasswordPage() {
  const { token = "", error: linkError = "" } = Route.useSearch();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const flight = useRef(createSingleFlight());
  const usable = Boolean(token) && !linkError;

  return (
    <StudioShell current="/login">
      <div className="mx-auto max-w-md">
        <p className="tape mb-3">Members only</p>
        <h1 className="font-display text-4xl leading-none">New password</h1>
        {done ? (
          <>
            <p className="mt-3 mb-6 text-muted">
              Done. Your password changed, and every device that was signed in has been signed out.
            </p>
            <Link to="/login" className="chip chip-on">
              Sign in
            </Link>
          </>
        ) : usable ? (
          <form
            className="mt-6 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (password.trim().length < 8) {
                setError("Use at least 8 characters in the password.");
                return;
              }
              if (password !== again) {
                setError("The two passwords don't match.");
                return;
              }
              void flight.current(async () => {
                setBusy(true);
                setError("");
                try {
                  const result = await authClient.resetPassword({ newPassword: password, token });
                  if (result.error) {
                    setError(
                      result.error.code === "INVALID_TOKEN"
                        ? "That link has expired or was already used. Ask for a new one from Sign in."
                        : (result.error.message ?? "That did not go through."),
                    );
                    return;
                  }
                  setDone(true);
                } catch {
                  setError("That did not go through. Check your connection and try again.");
                } finally {
                  setBusy(false);
                }
              });
            }}
          >
            <Input
              aria-label="New password"
              type="password"
              placeholder="New password"
              value={password}
              minLength={8}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <Input
              aria-label="Same password again"
              type="password"
              placeholder="Same password again"
              value={again}
              minLength={8}
              onChange={(event) => setAgain(event.target.value)}
              required
            />
            {error ? <p className="text-sm text-accent">{error}</p> : null}
            <Button type="submit" disabled={busy}>
              {busy ? "Saving" : "Save my new password"}
            </Button>
          </form>
        ) : (
          <>
            <p className="mt-3 mb-6 text-muted">
              That link has expired or was already used. Links work for one hour. Ask for a new one
              from Sign in, under "Forgot password?".
            </p>
            <Link to="/login" className="chip chip-on">
              Sign in
            </Link>
          </>
        )}
      </div>
    </StudioShell>
  );
}
