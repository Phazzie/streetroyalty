import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { aiBudgets, clearAiBudget, setAiBudget, vouchAiBudget } from "@/lib/ai/budgets-api";
import { AI_BUDGETS_ONLY, type AiBudgetBoard, type AiBudgetRow } from "@/lib/ai/budgets";

type Phase =
  | { name: "loading" }
  | { name: "closed" }
  | { name: "error"; message: string }
  | { name: "open"; board: AiBudgetBoard };

const dollars = (usd: number) => `$${usd.toFixed(2)}`;

/** Whole dollars without cents, as in "$15"; anything else with them. */
const roundDollars = (usd: number) => (Number.isInteger(usd) ? `$${usd}` : dollars(usd));

const SOURCE: Record<AiBudgetRow["source"], string> = {
  page: "set here",
  setting: "set in Vercel (AI_CLAUDE_BUDGETS)",
  list: "set in Vercel (bigger-share list)",
};

function shutOut(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : "";
  return message === AI_BUDGETS_ONLY || message === "Unauthorized";
}

/** Who gets how much Claude a day. The server checks that the viewer runs the shop. */
export function AiBudgetsBoard() {
  const { user, isPending } = useCurrentUserState();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [email, setEmail] = useState("");
  const [amount, setAmount] = useState("");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = useCallback((cause: unknown) => {
    if (shutOut(cause)) setPhase({ name: "closed" });
    else setSaid((cause instanceof Error && cause.message) || "That didn't work. Try again.");
  }, []);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (isPending) return;
    // A different person (or nobody) is looking now: nothing of the last board stays up.
    setPhase(userId ? { name: "loading" } : { name: "closed" });
    setSaid("");
    if (!userId) return;
    let current = true;
    aiBudgets()
      .then((board) => {
        if (current) setPhase({ name: "open", board });
      })
      .catch((cause: unknown) => {
        if (!current) return;
        if (shutOut(cause)) setPhase({ name: "closed" });
        else setPhase({ name: "error", message: (cause instanceof Error && cause.message) || "The budgets did not load." });
      });
    return () => {
      current = false;
    };
  }, [isPending, userId]);

  /** Shows the board a change sent back, or keeps the old one when only the re-read failed. */
  function after(board: AiBudgetBoard | null, done: string) {
    if (board) {
      setPhase({ name: "open", board });
      setSaid(done);
    } else {
      setSaid(`${done} The list didn't refresh; reload the page to see it.`);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaid("");
    try {
      const board = await setAiBudget({ data: { email, dailyUsd: Number(amount) } });
      after(board, `Saved ${dollars(Number(amount))} a day for ${email.trim().toLowerCase()}.`);
      setEmail("");
      setAmount("");
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: AiBudgetRow) {
    setBusy(true);
    setSaid("");
    try {
      const board = await clearAiBudget({ data: { email: row.email } });
      after(board, `Took away the budget set here for ${row.email}.`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }

  async function vouch(row: AiBudgetRow) {
    setBusy(true);
    setSaid("");
    try {
      const board = await vouchAiBudget({ data: { email: row.email } });
      after(board, `${row.email} is marked as theirs. Their budget counts from their next request.`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }

  if (phase.name === "loading") return <p className="text-muted">Loading…</p>;
  if (phase.name === "closed") return <p className="empty-state">{AI_BUDGETS_ONLY}</p>;
  if (phase.name === "error") return <p className="empty-state">{phase.message}</p>;
  const { board } = phase;

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <div>
        <h1 className="font-display text-4xl leading-none">AI budgets</h1>
        <p className="mt-2 text-muted">
          How much Claude each person can use in a day. The whole site can use {dollars(board.siteDailyUsd)} a day, and
          everyone without their own budget gets {dollars(board.usualUsd)}.{" "}
          {board.ownPotsUsd > 0
            ? `People with an own pot, set in Vercel, spend it from their own day, on top: ${roundDollars(board.ownPotsUsd)} a day now, so Claude can cost at most ${dollars(board.siteDailyUsd + board.ownPotsUsd)} a day. `
            : ""}
          When someone runs out, Grok takes over.
        </p>
        {board.people.some((row) => row.ownPotUsd > 0) ? (
          <p className="mt-1 text-sm text-muted">
            An own pot is changed only in Vercel (AI_CLAUDE_BUDGETS). A smaller monthly Claude budget doesn't lower it;
            only turning Claude off ($0 monthly or $0 usual share) stops it. Lowering or removing a pot during the day
            can stop Claude for everyone else until midnight UTC, because what it already spent still counts against the
            site's day. Grok still answers.
          </p>
        ) : null}
        <p className="mt-1 text-sm text-muted">
          A budget counts once the person has proven their email: signed in with Google or X, or confirmed the email we
          send.
        </p>
      </div>

      <form
        onSubmit={(event) => void save(event)}
        className="flex flex-wrap items-end gap-2 border-2 border-ink bg-surface p-4"
      >
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm">
          Email
          <Input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" />
        </label>
        <label className="flex w-32 flex-col gap-1 text-sm">
          Dollars a day
          <Input
            type="number"
            required
            min={0}
            max={10000}
            step="any"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </form>

      {said ? (
        <p role="status" className="text-sm">
          {said}
        </p>
      ) : null}

      {board.people.length === 0 ? (
        <p className="empty-state">Nobody has their own budget yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {board.people.map((row) => (
            <li
              key={row.email}
              className="flex flex-wrap items-center justify-between gap-3 border-2 border-ink bg-surface p-4"
            >
              <div className="min-w-0">
                <p className="break-all font-display">{row.email}</p>
                {row.ownPotUsd > 0 ? (
                  <>
                    {row.account === "proven" ? (
                      <p className="text-sm text-muted">
                        Own pot {roundDollars(row.ownPotUsd)} a day, set in Vercel. Adds up to{" "}
                        {roundDollars(row.ownPotUsd * 30)} a month on top of the monthly budget.
                        {row.spentTodayUsd != null ? ` Used ${dollars(row.spentTodayUsd)} today.` : ""}
                      </p>
                    ) : (
                      <p className="text-sm text-muted">
                        Own pot {roundDollars(row.ownPotUsd)} a day once their account is proven.
                      </p>
                    )}
                    {row.source === "page" ? (
                      <p className="text-sm text-muted">
                        {dollars(row.dailyUsd)} a day set here, replaced by the own pot set in Vercel.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm text-muted">
                    {dollars(row.dailyUsd)} a day, {SOURCE[row.source]}
                    {row.allowedUsd < row.dailyUsd ? ` (held to ${dollars(row.allowedUsd)} by the site's daily budget)` : ""}
                    {row.spentTodayUsd != null ? ` · used ${dollars(row.spentTodayUsd)} today` : ""}
                  </p>
                )}
                {row.account === "none" ? (
                  <p className="text-sm text-muted">No account uses this email yet.</p>
                ) : null}
                {row.account === "unproven" ? (
                  <p className="text-sm">
                    Not counting yet: this account signed up with a password and its email isn't proven. If you know
                    the account is really theirs, mark it.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {row.account === "unproven" ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void vouch(row)}>
                    It's really theirs
                  </Button>
                ) : null}
                {row.source === "page" ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void remove(row)}>
                    Remove
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
