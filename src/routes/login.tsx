import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StudioShell } from "@/components/studio/shell";
import { accountInputError } from "@/lib/auth/account-input";
import { authClient, authEnabled, signIn } from "@/lib/auth/client";
import { useOAuthProviders } from "@/lib/auth/oauth-buttons";
import { createSingleFlight } from "@/lib/ui/single-flight";
import { safeNext } from "@/lib/auth/next-path";
import { getAccountMail } from "@/lib/auth/account-mail.functions";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: pageTitle("Sign in") }] }),
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === "string" ? { next: search.next } : {},
  component: LoginPage,
});

function LoginPage() {
  const next = safeNext(Route.useSearch().next);
  const [mode, setMode] = useState<"in" | "up" | "forgot">("up");
  const [mailReady, setMailReady] = useState(false);
  const [sent, setSent] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const flight = useRef(createSingleFlight());
  const oauthProviders = useOAuthProviders();

  useEffect(() => {
    void getAccountMail()
      .then((mail) => setMailReady(mail.ready))
      .catch(() => setMailReady(false));
  }, []);

  function choose(next: typeof mode) {
    setMode(next);
    setError("");
    setSent("");
  }

  return (
    <StudioShell current="/login">
      <div className="mx-auto max-w-md">
        <p className="tape mb-3">Members only</p>
        <h1 className="font-display text-4xl leading-none">Sign in</h1>
        <p className="mt-2 mb-6 text-muted">Designs, the cart, and orders stay on your account.</p>
        {authEnabled ? (
          <>
            <div className="mb-4 flex gap-2">
              <button type="button" className={`chip ${mode === "up" ? "chip-on" : ""}`} onClick={() => choose("up")}>
                New account
              </button>
              <button type="button" className={`chip ${mode !== "up" ? "chip-on" : ""}`} onClick={() => choose("in")}>
                Sign in
              </button>
            </div>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (mode === "forgot") {
                  if (!email.trim()) {
                    setError("Type the email on your account.");
                    return;
                  }
                  void flight.current(async () => {
                    setBusy(true);
                    setError("");
                    try {
                      const result = await authClient.requestPasswordReset({
                        email: email.trim(),
                        redirectTo: "/reset-password",
                      });
                      if (result.error) {
                        setError(result.error.message ?? "That did not go through.");
                        return;
                      }
                      setSent(`If there's an account for ${email.trim()}, a link to pick a new password is on its way. It works for one hour.`);
                    } catch {
                      setError("That did not go through. Check your connection and try again.");
                    } finally {
                      setBusy(false);
                    }
                  });
                  return;
                }
                const problem = accountInputError({ mode, email, password, name });
                if (problem) {
                  setError(problem);
                  return;
                }
                void flight.current(async () => {
                  setBusy(true);
                  setError("");
                  try {
                    const result =
                      mode === "up"
                        ? await authClient.signUp.email({
                            email: email.trim(),
                            password,
                            name: name.trim() || email.trim().split("@")[0] || "Designer",
                            callbackURL: next,
                          })
                        : await authClient.signIn.email({ email: email.trim(), password, callbackURL: next });
                    if (result.error) {
                      setError(
                        result.error.code === "EMAIL_NOT_VERIFIED"
                          ? "Confirm your email first. We just sent you a fresh link."
                          : (result.error.message ?? "Could not sign in."),
                      );
                      return;
                    }
                    // With confirmation on, a new account has no session until the link is tapped.
                    if (mode === "up" && !result.data?.token) {
                      setSent(`Check ${email.trim()} for a link to confirm it's you. Tap it and you're in.`);
                      return;
                    }
                    window.location.href = next;
                  } catch (reason: unknown) {
                    setError(reason instanceof Error ? reason.message : "Could not sign in.");
                  } finally {
                    setBusy(false);
                  }
                });
              }}
            >
              {mode === "up" ? (
                <Input aria-label="Name" placeholder="Name" value={name} onChange={(event) => setName(event.target.value)} />
              ) : null}
              <Input aria-label="Email" type="email" placeholder="Email" value={email} onChange={(event) => setEmail(event.target.value)} required />
              {mode !== "forgot" ? (
                <Input aria-label="Password" type="password" placeholder="Password" value={password} minLength={8} onChange={(event) => setPassword(event.target.value)} required />
              ) : null}
              {error ? <p className="text-sm text-accent">{error}</p> : null}
              {sent ? (
                <p role="status" className="border-2 border-accent bg-surface px-3 py-2 text-sm">
                  {sent}
                </p>
              ) : null}
              <Button type="submit" disabled={busy}>
                {mode === "up" ? "Create account" : mode === "in" ? "Sign in" : "Send me a link"}
              </Button>
              {mailReady && mode === "in" ? (
                <button type="button" className="self-start text-sm text-muted underline underline-offset-4" onClick={() => choose("forgot")}>
                  Forgot password?
                </button>
              ) : null}
              {mode === "forgot" ? (
                <button type="button" className="self-start text-sm text-muted underline underline-offset-4" onClick={() => choose("in")}>
                  Back to sign in
                </button>
              ) : null}
            </form>
            {oauthProviders.length > 0 ? (
              <div className="mt-6 flex flex-col gap-2">
                {oauthProviders.map((provider) => (
                  <Button key={provider.providerId} variant="ghost" onClick={() => void signIn(provider.providerId, { callbackURL: next })}>
                    Continue with {provider.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <p>Sign-in is off.</p>
        )}
      </div>
    </StudioShell>
  );
}
