import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SignInCall } from "@/components/ai/sign-in-call";
import { Note, StudioShell } from "@/components/studio/shell";
import { isUnauthorized } from "@/lib/ai/access";
import { formatMoney } from "@/lib/pod/money";
import type { ShippingRate } from "@/lib/pod/types";
import { addressProblem } from "@/lib/studio/address-rules";
import { beginCheckout, cartList, getStudioConfig, paySandbox, shippingQuote } from "@/lib/studio/api";
import type { CartLine } from "@/lib/studio/models";
import { deliveryLine } from "@/lib/studio/order-words";
import { shortOrderId } from "@/lib/studio/shop-orders";
import { createSingleFlight } from "@/lib/ui/single-flight";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/checkout")({
  head: () => ({ meta: [{ title: pageTitle("Checkout") }] }),
  validateSearch: (search: Record<string, unknown>): { canceled?: string } => {
    if (search.canceled === "1" || search.canceled === 1) return { canceled: "1" };
    return {};
  },
  component: CheckoutPage,
});

const empty = {
  name: "",
  email: "",
  phone: "",
  countryCode: "US",
  address1: "",
  address2: "",
  city: "",
  stateCode: "",
  zip: "",
};
type Field = keyof typeof empty;

/** In the order people fill them on a phone. The labels are what the e2e fills by. */
const FIELDS: { key: Field; label: string; auto: string; span: string; type?: string; optional?: boolean }[] = [
  { key: "name", label: "Full name", auto: "name", span: "sm:col-span-6" },
  { key: "email", label: "Email", auto: "email", span: "sm:col-span-3", type: "email" },
  { key: "phone", label: "Phone", auto: "tel", span: "sm:col-span-3", type: "tel", optional: true },
  { key: "countryCode", label: "Country", auto: "country", span: "sm:col-span-2" },
  { key: "address1", label: "Street", auto: "address-line1", span: "sm:col-span-4" },
  { key: "address2", label: "Apt", auto: "address-line2", span: "sm:col-span-2", optional: true },
  { key: "city", label: "City", auto: "address-level2", span: "sm:col-span-4" },
  { key: "stateCode", label: "State", auto: "address-level1", span: "sm:col-span-3" },
  { key: "zip", label: "Postal code", auto: "postal-code", span: "sm:col-span-3" },
];

/** A change to any of these makes the quote stale. Name, email and phone don't. */
const ADDRESS_KEYS = new Set<Field>(["countryCode", "address1", "address2", "city", "stateCode", "zip"]);
/** Two-letter codes, upper-cased on blur. */
const CODE_KEYS = new Set<Field>(["countryCode", "stateCode"]);

function CheckoutPage() {
  const canceled = Route.useSearch().canceled === "1";
  const navigate = useNavigate();
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [sandboxPay, setSandboxPay] = useState(false);
  const [recipient, setRecipient] = useState(empty);
  const [rates, setRates] = useState<ShippingRate[]>([]);
  const [subtotal, setSubtotal] = useState(0);
  const [method, setMethod] = useState("");
  const [orderId, setOrderId] = useState("");
  const [total, setTotal] = useState(0);
  const [note, setNote] = useState(
    canceled ? "Payment canceled. Nothing was charged, and your bag is still here." : "",
  );
  /** Said beside the button that was pressed, so a phone shows it where the thumb is. */
  const [formNote, setFormNote] = useState("");
  const [payNote, setPayNote] = useState("");
  const [busy, setBusy] = useState(false);
  const flight = useRef(createSingleFlight());
  /** Counts address edits, so a quote that comes back for an address since changed is dropped. */
  const addressEdits = useRef(0);

  useEffect(() => {
    void cartList()
      .then(setLines)
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) setSignedOut(true);
        else setNote(reason instanceof Error ? reason.message : "Could not load your bag.");
      });
    void getStudioConfig()
      .then((config) => setSandboxPay(config.paymentsMode === "sandbox"))
      .catch(() => undefined);
  }, []);

  function setField(key: Field, value: string) {
    if (recipient[key] === value) return;
    setRecipient((current) => ({ ...current, [key]: value }));
    // The server upper-cases codes, so a blur that only upper-cases "ny" keeps the rates.
    const caseOnly = CODE_KEYS.has(key) && recipient[key].trim().toUpperCase() === value.trim().toUpperCase();
    if (!ADDRESS_KEYS.has(key) || caseOnly) return;
    addressEdits.current += 1;
    if (rates.length === 0 && !orderId) return;
    // The quote was for the old address. The server quotes again anyway; this keeps the page honest.
    setRates([]);
    setMethod("");
    setSubtotal(0);
    setOrderId("");
    setPayNote("");
    setFormNote("Address changed. Get shipping rates again.");
  }

  const rate = rates.find((item) => item.id === method);
  const shipping = rate?.rateCents ?? 0;

  return (
    <StudioShell current="/checkout">
      <h1 className="mb-2 font-display text-4xl leading-none">Checkout</h1>
      <p className="mb-6 max-w-xl text-muted">
        You pay on the next page. Your pieces are printed after the payment goes through, then they ship.
      </p>
      {note ? (
        <div className="mb-4">
          <Note>{note}</Note>
        </div>
      ) : null}
      {signedOut ? <SignInCall next="/checkout">Sign in to check out. Your bag is on your account.</SignInCall> : null}
      {lines && lines.length === 0 ? (
        <div className="empty-state grid max-w-3xl justify-items-start gap-3">
          <p className="font-display text-2xl leading-none uppercase">Your bag is empty.</p>
          <Link to="/rack" className="chip">
            Back to the rack
          </Link>
        </div>
      ) : null}
      {lines && lines.length > 0 ? (
        <>
          <section aria-labelledby="bag-head" className="relative mb-8 max-w-3xl border-2 border-ink bg-surface px-4 pt-6 pb-3">
            <h2 id="bag-head" className="tape absolute -top-3 left-3">
              Your bag
            </h2>
            <ul className="divide-y-2 divide-dashed divide-line">
              {lines.map((line) => (
                <li key={line.id} className="flex items-center gap-3 py-2">
                  {line.mockupUrl ? (
                    <img src={line.mockupUrl} alt="" width={40} height={40} decoding="async" className="size-10 shrink-0 border border-line object-cover" />
                  ) : (
                    <span aria-hidden="true" className="size-10 shrink-0 border border-line bg-sunk" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display uppercase">{line.title}</p>
                    <p className="text-sm text-muted">
                      {line.quantity} × {line.variantLabel}
                    </p>
                  </div>
                  {line.forSale ? (
                    <p className="tabular-nums">{formatMoney(line.unitCents * line.quantity)}</p>
                  ) : (
                    <p className="text-sm">Off the rack. Remove it in your bag.</p>
                  )}
                </li>
              ))}
            </ul>
            <Link to="/cart" className="mt-1 inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              Change the bag
            </Link>
          </section>
          <form
            className="grid max-w-3xl gap-4 sm:grid-cols-6"
            onSubmit={(event) => {
              event.preventDefault();
              const problem = addressProblem(recipient);
              if (problem) {
                setFormNote(problem);
                return;
              }
              const asked = addressEdits.current;
              void flight.current(async () => {
                setBusy(true);
                try {
                  const quote = await shippingQuote({ data: { recipient } });
                  if (addressEdits.current !== asked) {
                    setFormNote("Address changed. Get shipping rates again.");
                    return;
                  }
                  setRates(quote.rates);
                  setSubtotal(quote.subtotalCents);
                  setMethod(quote.rates[0]?.id ?? "");
                  setFormNote("");
                } catch (reason: unknown) {
                  setFormNote(reason instanceof Error ? reason.message : "No quote.");
                } finally {
                  setBusy(false);
                }
              });
            }}
          >
            <h2 className="font-display text-2xl leading-none uppercase sm:col-span-6">Ship to</h2>
            {FIELDS.map((field) => (
              <div key={field.key} className={`text-sm ${field.span}`}>
                <div className="mb-1 flex items-baseline gap-2">
                  <label htmlFor={`ship-${field.key}`} className="text-muted">
                    {field.label}
                  </label>
                  {field.optional ? <span className="text-xs text-subtle">optional</span> : null}
                </div>
                <Input
                  id={`ship-${field.key}`}
                  value={recipient[field.key]}
                  type={field.type ?? "text"}
                  autoComplete={field.auto}
                  maxLength={CODE_KEYS.has(field.key) ? 2 : undefined}
                  inputMode={field.key === "zip" && recipient.countryCode.trim().toUpperCase() === "US" ? "numeric" : undefined}
                  onChange={(event) => setField(field.key, event.target.value)}
                  onBlur={
                    CODE_KEYS.has(field.key)
                      ? (event) => setField(field.key, event.target.value.trim().toUpperCase())
                      : undefined
                  }
                />
              </div>
            ))}
            <div className="grid justify-items-start gap-3 sm:col-span-6">
              <Button type="submit" disabled={busy}>
                Shipping rates
              </Button>
              {formNote ? <Note>{formNote}</Note> : null}
            </div>
          </form>
        </>
      ) : null}
      {rates.length > 0 ? (
        <section className="mt-8 max-w-3xl border-2 border-ink bg-surface p-4">
          <fieldset>
            <legend className="mb-3 font-display text-2xl leading-none uppercase">Shipping</legend>
            <div className="flex flex-col gap-2">
              {rates.map((item) => (
                <label
                  key={item.id}
                  className="flex min-h-11 cursor-pointer items-start gap-3 border-2 border-line px-3 py-2 has-[:checked]:border-ink has-[:checked]:shadow-[inset_6px_0_0_var(--color-accent-deco)]"
                >
                  <input type="radio" name="ship" className="mt-1 size-5 accent-accent" checked={method === item.id} onChange={() => setMethod(item.id)} />
                  <span className="flex-1">
                    <span className="block">
                      {item.name} · {formatMoney(item.rateCents)}
                    </span>
                    {deliveryLine(item) ? <span className="block text-sm text-muted">{deliveryLine(item)}</span> : null}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <dl aria-label="What you pay" className="mt-4 border-t-2 border-dashed border-line pt-3 tabular-nums">
            <div className="flex justify-between gap-3">
              <dt>Pieces</dt>
              <dd>{formatMoney(subtotal)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>Shipping</dt>
              <dd>{formatMoney(shipping)}</dd>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-3 border-t-2 border-ink pt-2">
              <dt className="font-display text-xl uppercase">
                Total <span className="font-sans text-sm normal-case text-muted">before tax</span>
              </dt>
              <dd className="font-display text-3xl">{formatMoney(subtotal + shipping)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-sm text-muted">Sales tax, where it applies, is added on the payment page.</p>
          <p className="text-sm text-muted">
            Printing comes first.{" "}
            <Link to="/shipping" className="inline-flex min-h-11 items-center text-fg underline underline-offset-4">
              How long it takes
            </Link>
          </p>
          <Button
            className="mt-2 w-full sm:w-auto"
            disabled={busy || !method}
            onClick={() => {
              void flight.current(async () => {
                setBusy(true);
                try {
                  const result = await beginCheckout({ data: { recipient, shippingMethod: method } });
                  if (result.mode === "stripe" && result.url) {
                    window.location.href = result.url;
                    return;
                  }
                  setOrderId(result.orderId);
                  setTotal(result.totalCents);
                  setPayNote("");
                } catch (reason: unknown) {
                  setPayNote(reason instanceof Error ? reason.message : "Checkout failed.");
                } finally {
                  setBusy(false);
                }
              });
            }}
          >
            {sandboxPay ? "Place test order" : "Go to payment"}
          </Button>
        </section>
      ) : null}
      {orderId ? (
        <section className="mt-6 max-w-3xl border-2 border-accent bg-surface p-4">
          <h2 className="font-display text-2xl">Test payment</h2>
          <p className="mt-2 text-muted">
            Order {shortOrderId(orderId)} for {formatMoney(total)} is waiting. Confirm to send it to the printer. No card is charged.
          </p>
          <Button
            className="mt-4"
            disabled={busy}
            onClick={() => {
              void flight.current(async () => {
                setBusy(true);
                try {
                  await paySandbox({ data: { orderId } });
                  void navigate({ to: "/orders" });
                } catch (reason: unknown) {
                  setPayNote(reason instanceof Error ? reason.message : "Payment failed.");
                } finally {
                  setBusy(false);
                }
              });
            }}
          >
            Confirm test payment
          </Button>
        </section>
      ) : null}
      {payNote ? (
        <div className="mt-4 max-w-3xl">
          <Note>{payNote}</Note>
        </div>
      ) : null}
    </StudioShell>
  );
}
