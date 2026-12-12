import { useEffect, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { SignInCall } from "@/components/ai/sign-in-call";
import { isUnauthorized } from "@/lib/ai/access";
import { Note, StudioShell } from "@/components/studio/shell";
import { formatMoney } from "@/lib/pod/money";
import { confirmStripeReturn, linkWebhooks, myOrders, shopOrders, studioAccess } from "@/lib/studio/api";
import type { OrderSummary } from "@/lib/studio/models";
import { returnNote } from "@/lib/studio/return-note";
import { orderDate, shippingWord, statusWords } from "@/lib/studio/order-words";
import { buyerOrderNote, shortOrderId, webLink } from "@/lib/studio/shop-orders";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/orders")({
  head: () => ({ meta: [{ title: pageTitle("Your orders") }] }),
  validateSearch: (search: Record<string, unknown>): { session_id?: string } => {
    const sessionId = typeof search.session_id === "string" ? search.session_id : "";
    return sessionId ? { session_id: sessionId } : {};
  },
  component: OrdersPage,
});

function OrdersPage() {
  const sessionId = Route.useSearch().session_id ?? "";
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [note, setNote] = useState("");
  const [linking, setLinking] = useState(false);
  const [admin, setAdmin] = useState(false);
  /** Paid orders on the shop's rail, so someone sees them here even with mail off. */
  const [stuck, setStuck] = useState(0);
  const [signedOut, setSignedOut] = useState(false);

  function reload() {
    void myOrders()
      .then(setOrders)
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          setSignedOut(true);
          return;
        }
        setNote(reason instanceof Error ? reason.message : "Could not load your orders.");
      });
  }

  useEffect(() => {
    void studioAccess()
      .then((access) => {
        setAdmin(access.admin);
        if (access.admin) {
          void shopOrders()
            .then((board) => setStuck(board.stuck.length))
            .catch(() => setStuck(0));
        }
      })
      .catch(() => setAdmin(false));
  }, []);

  useEffect(() => {
    if (sessionId) {
      void confirmStripeReturn({ data: { sessionId } })
        .then((result) => setNote(returnNote(result)))
        .catch((reason: unknown) =>
          setNote(reason instanceof Error ? reason.message : "Could not confirm payment."),
        )
        .finally(reload);
      return;
    }
    reload();
  }, [sessionId]);

  return (
    <StudioShell current="/orders">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl leading-none">Orders</h1>
        {admin ? (
          <div className="flex flex-wrap gap-2">
            <Link to="/shop-orders" className="chip gap-2">
              Shop orders
              {stuck > 0 ? (
                <span className="bg-accent px-1.5 text-accent-fg tabular-nums">{stuck} stuck</span>
              ) : null}
            </Link>
            <Link to="/budgets" className="chip">
              AI budgets
            </Link>
            <Button
              variant="ghost"
              disabled={linking}
              onClick={() => {
                setLinking(true);
                void linkWebhooks()
                  .then((result) => {
                    setNote(
                      result.mode === "sandbox"
                        ? `Sandbox mode. When you go live, point Printful at ${result.url}`
                        : !result.saved
                          ? `Printful will post to ${result.url}, but it sent no signing key. Press Connect webhooks again.`
                          : result.lasting
                            ? `Connected. Printful will post to ${result.url}, and the site keeps the key it signs with.`
                            : `Connected, but with no database set the key is forgotten when the site restarts.`,
                    );
                  })
                  .catch((reason: unknown) =>
                    setNote(
                      reason instanceof Error ? reason.message : "Could not register webhooks.",
                    ),
                  )
                  .finally(() => setLinking(false));
              }}
            >
              Connect webhooks
            </Button>
          </div>
        ) : null}
      </div>
      {signedOut ? (
        <div className="mb-4 max-w-md">
          <SignInCall next="/orders">Sign in to see your orders.</SignInCall>
        </div>
      ) : null}
      {note ? (
        <div className="mb-4">
          <Note>{note}</Note>
        </div>
      ) : null}
      {orders && orders.length === 0 ? (
        <p className="empty-state">No orders yet. The rack is waiting.</p>
      ) : null}
      <ul className="flex flex-col gap-4">
        {(orders ?? []).map((order) => (
          <OrderCard key={order.id} order={order} />
        ))}
      </ul>
    </StudioShell>
  );
}

/** The card's edge says where it stands at a glance: held, stopped or waiting, or on its way. */
function edge(order: OrderSummary): string {
  const words = statusWords(order);
  if (words === "On hold") return "shadow-[inset_6px_0_0_var(--color-warn)]";
  if (words.startsWith("Canceled") || words === "Waiting for payment") return "shadow-[inset_6px_0_0_var(--color-steel)]";
  return "shadow-[inset_6px_0_0_var(--color-accent-deco)]";
}

function OrderCard({ order }: { order: OrderSummary }) {
  const note = buyerOrderNote(order);
  const tracking = webLink(order.trackingUrl);
  return (
    <li className={`border-2 border-ink bg-surface ${edge(order)}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-line py-2 pr-4 pl-6 text-sm">
        <p className="font-display tracking-[0.12em] uppercase">Order {shortOrderId(order.id)}</p>
        <time dateTime={order.createdAt} className="text-muted">
          {orderDate(order.createdAt)}
        </time>
      </div>
      <div className="py-3 pr-4 pl-6">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <h2 className="font-display text-3xl leading-none uppercase">{statusWords(order)}</h2>
          {order.sandbox ? (
            <p className="-rotate-2 border-2 border-dashed border-steel px-2 py-0.5 font-display text-xs tracking-[0.12em] text-steel uppercase">
              Practice order: not charged, not printed
            </p>
          ) : null}
        </div>
        {note ? (
          <p className="mt-2 max-w-xl text-sm">
            {note} Questions?{" "}
            <Link to="/contact" className="underline underline-offset-4">
              Write to the shop
            </Link>
            .
          </p>
        ) : null}
        <ul className="mt-3 text-sm">
          {order.items.map((item, index) => (
            <li key={`${order.id}-${index}`} className="flex justify-between gap-3 py-0.5">
              <span>
                {item.quantity} × {item.title} ({item.variantLabel})
              </span>
              <span className="tabular-nums">{formatMoney(item.unitCents * item.quantity, order.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-2 border-t-2 border-dashed border-line pt-2 text-sm tabular-nums">
          <div className="flex justify-between gap-3">
            <dt>Shipping {shippingWord(order.shippingMethod)}</dt>
            <dd>{formatMoney(order.shippingCents, order.currency)}</dd>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3">
            <dt className="font-display text-lg uppercase">Total</dt>
            <dd className="text-right">
              <span className="font-display text-2xl">{formatMoney(order.totalCents + order.taxCents, order.currency)}</span>
              {order.taxCents > 0 ? (
                <span className="block text-muted">incl. {formatMoney(order.taxCents, order.currency)} tax</span>
              ) : null}
            </dd>
          </div>
        </dl>
        {order.refundedCents > 0 ? (
          <p className="text-right text-sm tabular-nums">Refunded {formatMoney(order.refundedCents, order.currency)}</p>
        ) : null}
        {order.shipTo ? (
          <p className="mt-3 text-sm text-muted">
            Ships to {[order.shipTo.name, order.shipTo.line].filter(Boolean).join(", ")}
          </p>
        ) : null}
        {order.trackingNumber ? (
          <p className="mt-2 text-sm">
            Tracking{" "}
            {tracking ? (
              <a className="underline" href={tracking}>
                {order.trackingNumber}
              </a>
            ) : (
              order.trackingNumber
            )}
          </p>
        ) : null}
      </div>
    </li>
  );
}
