import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { ReportStyles, Stamp } from "@/components/reports/stamp";
import { plural, waitingFor } from "@/components/reports/reasons";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { formatMoney } from "@/lib/pod/money";
import { markOrderHandled, retryPrint, shopOrders } from "@/lib/studio/api";
import type { ShopOrder, ShopOrderBoard } from "@/lib/studio/models";
import {
  CANCELED_WORDS,
  HELD_WORDS,
  SHOP_ONLY,
  mailLink,
  shortOrderId,
  webLink,
} from "@/lib/studio/shop-orders";

type Phase =
  | { name: "loading" }
  | { name: "closed" }
  | { name: "error"; message: string }
  | { name: "open"; board: ShopOrderBoard };

type Stuck = NonNullable<ShopOrder["stuck"]>;

/** How each kind of stuck order reads on its ticket. */
const JAM: Record<Stuck, { word: string; color: string; what: string }> = {
  failed: {
    word: "Jammed",
    color: "var(--color-flare)",
    what: "Paid, but the printer would not take it. Nothing printed yet.",
  },
  printer: {
    word: "Failed at Printful",
    color: "var(--color-flare)",
    what: "Paid, and Printful took it, then reported it failed. Open it in the Printful dashboard to see why and fix or cancel it there, then mark it handled.",
  },
  needs_review: {
    word: "On hold",
    color: "var(--color-accent-deco)",
    what: "Paid, but the amount did not match the order, so it was held. Refund it in Stripe, then mark it handled.",
  },
  canceled: {
    word: "Canceled at Printful",
    color: "var(--color-flare)",
    what: CANCELED_WORDS,
  },
  held: {
    word: "Held at Printful",
    color: "var(--color-accent-deco)",
    what: HELD_WORDS,
  },
  refunded: {
    word: "Refunded, still at Printful",
    color: "var(--color-wine-red)",
    what: "The money went back in Stripe (a refund or a dispute), but Printful still has the order. Don't approve anything there: cancel it if it hasn't started, then mark it handled.",
  },
  stalled: {
    word: "Stalled",
    color: "var(--color-wine-red)",
    what: "Paid, and a send to the printer started but never finished. Send it again.",
  },
};

/** Said before a ticket comes off the rail. A hold comes back on its own if Printful holds it again. */
function settleWarning(stuck: Stuck): string {
  if (stuck === "held") {
    return "Only take it off the rail once it is sorted out in the Printful dashboard. If Printful holds it again, it comes back.";
  }
  if (stuck === "refunded") {
    return "Only take it off the rail once it is canceled at Printful, or it has started and you have sorted it out with the buyer.";
  }
  return "Only take it off the rail once it is dealt with: refunded in Stripe, or sorted out with the buyer. Nothing is sent to the printer.";
}

/** A printer cancel whose buyer disputed the charge: Stripe settles the money, so no refund on top. */
const DISPUTED_CANCEL =
  "The buyer paid and then disputed the charge, and Printful canceled the order. Nothing will ship. Don't refund it too: answer the dispute in Stripe, then mark it handled.";

/** Tickets whose order Printful already has, so its own order number helps find it there. */
const AT_PRINTFUL: Stuck[] = ["printer", "canceled", "held", "refunded"];

/** "stuck 3 hours" / "3 hours ago", or plain "just now". */
function since(iso: string, lead: string): string {
  const span = waitingFor(iso);
  if (span === "just now") return span;
  return lead ? `${lead} ${span}` : `${span} ago`;
}

export function ShopOrdersBoard() {
  const { user, isPending } = useCurrentUserState();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [settled, setSettled] = useState<Record<string, string>>({});
  const [said, setSaid] = useState("");
  const [checking, setChecking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const timers = useRef<number[]>([]);

  const load = useCallback(async () => {
    try {
      const board = await shopOrders();
      // Stamps belong to the last look. A ticket that comes back (sent, then failed again) has to be pressable.
      setSettled({});
      setPhase({ name: "open", board });
    } catch (cause: unknown) {
      const message = cause instanceof Error ? cause.message : "";
      if (message === SHOP_ONLY || message === "Unauthorized") setPhase({ name: "closed" });
      else setPhase({ name: "error", message: message || "The board did not load." });
    }
  }, []);

  useEffect(() => {
    if (isPending) return;
    if (!user) {
      setPhase({ name: "closed" });
      return;
    }
    void load();
  }, [isPending, user, load]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => window.clearTimeout(timer));
  }, []);

  /** The stamp lands, the ticket folds away, then the board reloads so Recent shows the new state. */
  function onSettled(order: ShopOrder, stamp: string, line: string) {
    setSettled((current) => ({ ...current, [order.id]: stamp }));
    setSaid(line);
    timers.current.push(
      window.setTimeout(() => {
        void load();
        heading.current?.focus({ preventScroll: true });
      }, 1500),
    );
  }

  if (phase.name === "loading") {
    return <p className="pending-pulse text-muted">One moment.</p>;
  }

  if (phase.name === "closed") {
    return (
      <div>
        <p className="tag">Shop orders</p>
        <h1 className="mt-3 font-display text-4xl leading-none">The print rail</h1>
        <p className="mt-3 max-w-xl text-muted">{SHOP_ONLY}</p>
      </div>
    );
  }

  return (
    <div>
      <ReportStyles />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="tag">Back room</p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="mt-3 font-display text-4xl leading-none focus:outline-none"
          >
            Shop orders
          </h1>
        </div>
        {phase.name === "open" ? (
          <button
            type="button"
            className="chip"
            aria-disabled={checking}
            onClick={() => {
              if (checking) return;
              setChecking(true);
              void load().finally(() => setChecking(false));
            }}
          >
            {checking ? "Checking" : "Check again"}
          </button>
        ) : null}
      </div>
      <p className="mt-2 max-w-xl text-muted">
        Paid orders that did not make it to the printer, or that Printful is holding or canceled,
        hang on the rail, oldest first. The buyer sees a plain note that you are on it. They never
        see the printer's words.
      </p>
      {phase.name === "open" && !phase.board.mailOn ? (
        <p className="mt-3 max-w-xl border-l-4 border-accent pl-3 text-sm">
          Email alerts are off: no mail sender is set, so this page is the only place stuck orders
          show up.
        </p>
      ) : null}
      <p role="status" aria-live="polite" className="sr-only">
        {said}
      </p>

      {phase.name === "error" ? (
        <div className="mt-6 border-2 border-accent bg-surface p-4">
          <p role="alert">{phase.message}</p>
          <Button
            variant="ghost"
            className="mt-3"
            onClick={() => {
              setPhase({ name: "loading" });
              void load();
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}

      {phase.name === "open" ? (
        <>
          <p className="mt-5 font-display text-sm tracking-wide uppercase">
            {plural(phase.board.stuck.length, "ticket", "tickets")} on the rail
          </p>
          <div className="sr-so-rail mt-3" aria-hidden />
          {phase.board.stuck.length === 0 ? (
            <p className="empty-state mt-3">Nothing stuck. Every paid order went to the printer.</p>
          ) : (
            <ol className="mt-1 grid gap-5 lg:grid-cols-2">
              {phase.board.stuck.map((order, index) => (
                <li key={order.id} className="min-w-0">
                  <Ticket
                    order={order}
                    index={index}
                    stamp={settled[order.id] ?? null}
                    onSettled={onSettled}
                  />
                </li>
              ))}
            </ol>
          )}
          <Recent orders={phase.board.recent} />
        </>
      ) : null}
      <style>{CSS}</style>
    </div>
  );
}

function Ticket({
  order,
  index,
  stamp,
  onSettled,
}: {
  order: ShopOrder;
  index: number;
  stamp: string | null;
  onSettled: (order: ShopOrder, stamp: string, line: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const jam = JAM[order.stuck ?? "failed"];
  const number = shortOrderId(order.id);
  const canPrint = order.stuck === "failed" || order.stuck === "stalled";
  const mail = mailLink(order.buyerEmail, `Your order ${number}`);
  const canSettle = order.stuck !== null && order.stuck !== "stalled";
  const sheet = order.stuck === "held" ? webLink(order.holdLink) : null;
  const note =
    order.stuck === "held"
      ? { label: "Printful said", text: order.holdReason }
      : { label: order.stuck === "canceled" ? "Printful said" : "Printer said", text: order.failureReason };

  async function act(kind: "print" | "handled") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (kind === "print") {
        const result = await retryPrint({ data: { orderId: order.id } });
        if (result.status === "in_progress") {
          setError(
            "It's being sent to the printer right now by another tab or a payment notice. Check again in a minute.",
          );
          return;
        }
        onSettled(order, "Sent", `Order ${number} went to the printer.`);
      } else {
        await markOrderHandled({ data: { orderId: order.id } });
        onSettled(order, "Handled", `Order ${number} is off the rail.`);
      }
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message ? cause.message : "That did not go through.",
      );
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article
      className="sr-rep-docket sr-rep-docket-in sr-so-ticket relative border-2 border-ink bg-surface"
      data-settled={stamp ? "true" : "false"}
      style={
        {
          "--sr-rep-delay": `${Math.min(index, 8) * 70}ms`,
          "--sr-so-jam": jam.color,
        } as CSSProperties
      }
      aria-label={`Order ${number}, ${jam.word.toLowerCase()}`}
    >
      <span className="sr-so-clip" aria-hidden />
      <header className="flex items-start justify-between gap-3 border-b-2 border-line p-3 pt-5">
        <div className="min-w-0">
          <p className="font-display text-[0.7rem] tracking-widest text-muted uppercase">
            No. {number}
            <span className="text-subtle"> / </span>
            {order.sandbox ? "Test" : "Live"}
            <span className="text-subtle"> / </span>
            {since(order.updatedAt, "stuck")}
          </p>
          <h2 className="sr-so-word mt-1 font-display text-3xl leading-none uppercase">
            {jam.word}
          </h2>
        </div>
        <p className="shrink-0 text-right leading-none">
          <span className="display block text-4xl tabular-nums">
            {formatMoney(order.totalCents, order.currency)}
          </span>
          <span className="font-display text-[0.7rem] tracking-widest text-muted uppercase">
            paid
          </span>
        </p>
      </header>

      <div className="grid gap-3 p-3">
        <p className="text-sm">
          {order.stuck === "canceled" && order.disputed ? DISPUTED_CANCEL : jam.what}
        </p>
        <p className="text-sm">
          <span className="font-display text-[0.7rem] tracking-widest text-muted uppercase">
            Buyer{" "}
          </span>
          {order.buyerName || "No name"}
          {order.buyerEmail ? (
            <>
              {" / "}
              {mail ? (
                <a
                  className="inline-flex min-h-11 items-center break-all underline decoration-2 underline-offset-4"
                  href={mail}
                >
                  {order.buyerEmail}
                </a>
              ) : (
                <span className="break-all">{order.buyerEmail}</span>
              )}
            </>
          ) : null}
        </p>
        <ul className="text-sm">
          {order.items.map((item, itemIndex) => (
            <li key={`${order.id}-${itemIndex}`}>
              {item.quantity} × {item.title}
              {item.variantLabel ? ` (${item.variantLabel})` : ""}
            </li>
          ))}
        </ul>
        {order.printfulOrderId && AT_PRINTFUL.includes(order.stuck ?? "failed") ? (
          <p className="text-sm">
            <span className="font-display text-[0.7rem] tracking-widest text-muted uppercase">
              Printful No.{" "}
            </span>
            <span className="break-all tabular-nums">{order.printfulOrderId}</span>
          </p>
        ) : null}
        {note.text ? (
          <p className="paper sr-so-note border-2 border-ink p-3 text-sm break-words">
            <span className="block font-display text-[0.7rem] tracking-widest uppercase">
              {note.label}
            </span>
            {note.text}
          </p>
        ) : null}
        {sheet ? (
          <a
            className="inline-flex min-h-11 items-center justify-self-start font-display text-sm tracking-wide uppercase underline decoration-2 underline-offset-4"
            href={sheet}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open approval sheet
          </a>
        ) : null}
      </div>

      <div className="border-t-2 border-line p-3">
        {error ? (
          <p role="alert" className="mb-3 border-2 border-accent bg-bg px-3 py-2 text-sm">
            {error}
          </p>
        ) : null}
        {asking ? (
          <div>
            <p className="mb-3">{settleWarning(order.stuck ?? "failed")}</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button
                autoFocus
                className="sm:flex-1"
                disabled={busy}
                onClick={() => void act("handled")}
              >
                {busy ? "Working" : "It's handled"}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
                Not yet
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row">
            {canPrint ? (
              <Button
                className="sm:flex-1"
                disabled={busy || Boolean(stamp)}
                onClick={() => void act("print")}
              >
                {busy ? "Sending" : "Send to print again"}
              </Button>
            ) : null}
            {canSettle ? (
              <Button
                variant="ghost"
                className="sm:flex-1"
                disabled={busy || Boolean(stamp)}
                onClick={() => setAsking(true)}
              >
                {order.stuck === "needs_review" || (order.stuck === "canceled" && !order.disputed)
                  ? "I refunded it"
                  : "Mark handled"}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {stamp ? (
        <div className="absolute inset-0 grid place-items-center overflow-hidden bg-bg/85">
          <Stamp tone={stamp === "Sent" ? "ink" : "pink"}>{stamp}</Stamp>
        </div>
      ) : null}
    </article>
  );
}

function Recent({ orders }: { orders: ShopOrder[] }) {
  return (
    <section className="mt-10">
      <h2 className="font-display text-sm tracking-wide uppercase">Latest paid orders</h2>
      {orders.length === 0 ? (
        <p className="empty-state mt-3">No paid orders yet.</p>
      ) : (
        <ol className="mt-3 border-2 border-ink bg-surface">
          {orders.map((order) => (
            <li
              key={order.id}
              className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 gap-y-1 border-b-2 border-line px-3 py-2 last:border-b-0"
            >
              <span className="font-display text-xs tracking-widest tabular-nums">
                {shortOrderId(order.id)}
              </span>
              <span className="min-w-0 truncate text-sm">
                {order.buyerName || order.buyerEmail || "No name"}
                <span className="text-muted">
                  {" / "}
                  {plural(
                    order.items.reduce((sum, item) => sum + item.quantity, 0),
                    "piece",
                    "pieces",
                  )}
                  {" / "}
                  {since(order.createdAt, "")}
                </span>
              </span>
              <span className="text-right text-sm tabular-nums">
                {formatMoney(order.totalCents, order.currency)}
              </span>
              <span className="col-span-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="sr-so-status" data-stuck={order.stuck ? "true" : "false"}>
                  {order.status.replaceAll("_", " ")}
                </span>
                {order.sandbox ? <span className="text-muted">Test</span> : null}
                {webLink(order.trackingUrl) ? (
                  <a
                    className="inline-flex min-h-11 items-center underline underline-offset-2"
                    href={webLink(order.trackingUrl) ?? undefined}
                  >
                    Tracking
                  </a>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const CSS = `
/* The rail the tickets hang from: a steel bar with a highlight. */
.sr-so-rail {
  height: 10px;
  border: 2px solid var(--color-ink);
  background: linear-gradient(180deg, var(--color-subtle), var(--color-surface) 60%, var(--color-ink));
}
.sr-so-ticket { border-top: 6px solid var(--sr-so-jam); }
/* The clip that holds the ticket on the rail. */
.sr-so-clip {
  position: absolute;
  top: -14px;
  left: 50%;
  width: 34px;
  height: 18px;
  margin-left: -17px;
  border: 2px solid var(--color-ink);
  background: var(--color-subtle);
}
.sr-so-word { color: var(--sr-so-jam); }
.sr-so-note { transform: rotate(-0.4deg); }
.sr-so-status {
  padding: 0.1rem 0.45rem;
  border: 2px solid var(--color-ink);
  font-family: var(--font-display);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.sr-so-status[data-stuck="true"] { background: var(--color-flare); color: var(--color-ink); }
@media (prefers-reduced-motion: reduce) {
  .sr-so-note { transform: none; }
}
`;
