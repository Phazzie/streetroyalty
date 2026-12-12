import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { SignInCall } from "@/components/ai/sign-in-call";
import { isUnauthorized } from "@/lib/ai/access";
import { StudioShell } from "@/components/studio/shell";
import { formatMoney } from "@/lib/pod/money";
import { cartList, cartNudge, cartSet } from "@/lib/studio/api";
import type { CartLine } from "@/lib/studio/models";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/cart")({
  head: () => ({ meta: [{ title: pageTitle("Your bag") }] }),
  component: CartPage,
});

function CartPage() {
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [pendingId, setPendingId] = useState("");
  const pendingRef = useRef("");

  function reload() {
    void cartList()
      .then(setLines)
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          setSignedOut(true);
          return;
        }
        setError(reason instanceof Error ? reason.message : "Could not load the cart.");
      });
  }

  useEffect(() => {
    reload();
  }, []);

  // A piece its maker took down is not counted, and checkout waits until it is removed.
  const total = (lines ?? [])
    .filter((line) => line.forSale)
    .reduce((sum, line) => sum + line.unitCents * line.quantity, 0);
  const offRack = (lines ?? []).some((line) => !line.forSale);

  function nudge(cartId: string, delta: -1 | 1) {
    change(cartId, () => cartNudge({ data: { cartId, delta } }));
  }

  function remove(cartId: string) {
    change(cartId, () => cartSet({ data: { cartId, quantity: 0 } }));
  }

  function change(cartId: string, write: () => Promise<unknown>) {
    if (pendingRef.current) return;
    pendingRef.current = cartId;
    setPendingId(cartId);
    void write()
      .then(() => reload())
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not update the cart."))
      .finally(() => {
        pendingRef.current = "";
        setPendingId("");
      });
  }

  return (
    <StudioShell current="/cart">
      <h1 className="mb-4 font-display text-4xl leading-none">Cart</h1>
      {signedOut ? (
        <div className="mb-4 max-w-md">
          <SignInCall next="/cart">The cart lives on your account. Sign in to fill it.</SignInCall>
        </div>
      ) : null}
      {error ? <p className="mb-4 border-2 border-accent p-4">{error}</p> : null}
      {lines && lines.length === 0 ? <p className="empty-state">Nothing in the bag. The shop is open.</p> : null}
      <ul className="flex flex-col gap-3">
        {(lines ?? []).map((line) => (
          <li key={line.id} className="grid grid-cols-[5rem_1fr] gap-3 border-2 border-ink bg-surface p-3 sm:grid-cols-[6rem_1fr_auto]">
            {line.mockupUrl ? <img src={line.mockupUrl} alt="" loading="lazy" decoding="async" className="aspect-square w-full object-cover" /> : <div className="aspect-square bg-bg" />}
            <div>
              <p className="font-display uppercase">{line.title}</p>
              <p className="text-sm text-muted">{line.variantLabel}</p>
              {line.forSale ? <p>{formatMoney(line.unitCents)}</p> : <p className="text-sm">It's off the rack now.</p>}
            </div>
            {line.forSale ? (
              <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                <Button variant="ghost" className="max-sm:min-w-11" aria-label={`Fewer ${line.title}`} disabled={pendingId === line.id} onClick={() => nudge(line.id, -1)}>
                  −
                </Button>
                <span className="min-w-6 text-center">{line.quantity}</span>
                <Button variant="ghost" className="max-sm:min-w-11" aria-label={`More ${line.title}`} disabled={pendingId === line.id || line.quantity >= 10} onClick={() => nudge(line.id, 1)}>
                  +
                </Button>
              </div>
            ) : (
              <div className="col-span-2 flex items-center sm:col-span-1">
                <Button variant="ghost" aria-label={`Remove ${line.title}`} disabled={pendingId === line.id} onClick={() => remove(line.id)}>
                  Remove
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {lines && lines.length > 0 ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="font-display text-2xl">{formatMoney(total)} before shipping</p>
          {offRack ? (
            <p className="text-sm text-muted">Remove pieces that are off the rack to check out.</p>
          ) : (
            <Link to="/checkout" className="chip chip-on">
              Checkout
            </Link>
          )}
        </div>
      ) : null}
    </StudioShell>
  );
}
