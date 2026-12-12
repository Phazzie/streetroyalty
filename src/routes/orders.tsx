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
import { buyerOrderNote, webLink } from "@/lib/studio/shop-orders";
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
      <ul className="flex flex-col gap-3">
        {(orders ?? []).map((order) => (
          <li key={order.id} className="border-2 border-ink bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-display uppercase">{order.status.replaceAll("_", " ")}</p>
              <p>
                {formatMoney(order.totalCents + order.taxCents)}
                {order.taxCents > 0 ? (
                  <span className="text-sm text-muted"> incl. {formatMoney(order.taxCents)} tax</span>
                ) : null}
                {order.refundedCents > 0 ? <span className="block text-sm">Refunded {formatMoney(order.refundedCents)}</span> : null}
              </p>
            </div>
            <p className="text-sm text-muted">
              {order.sandbox ? "Sandbox" : "Live"} · payment {order.paymentStatus}
            </p>
            {buyerOrderNote(order) ? <p className="mt-2 text-sm">{buyerOrderNote(order)}</p> : null}
            <ul className="mt-2 text-sm">
              {order.items.map((item, index) => (
                <li key={`${order.id}-${index}`}>
                  {item.quantity} × {item.title} ({item.variantLabel})
                </li>
              ))}
            </ul>
            {order.trackingNumber ? (
              <p className="mt-2 text-sm">
                Tracking{" "}
                {webLink(order.trackingUrl) ? (
                  <a className="underline" href={webLink(order.trackingUrl) ?? undefined}>
                    {order.trackingNumber}
                  </a>
                ) : (
                  order.trackingNumber
                )}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </StudioShell>
  );
}
