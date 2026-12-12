import { useEffect, useId, useState } from "react";
import { SeamBar } from "@/components/made/seam-bar";
import { bpsToPercent, DEFAULT_CARD_FEE, splitRetail, type CardFee } from "@/lib/made/math";
import { formatMoney } from "@/lib/pod/money";
import { pieceSplit } from "@/lib/stores/pricing";
import { getStudioConfig } from "@/lib/studio/api";

type Config = { markup: number; currency: string };

/**
 * "Where the money goes" for one piece. Making it is the printer's price for the size when
 * the page knows it, and an estimate from the studio markup when it doesn't. A designer's
 * share is recorded with each sale but not paid out yet, and it says so.
 */
export function MoneySplit({
  retailCents,
  productType,
  makingCents = null,
  storeKind = "house",
  houseBps = 0,
  cardFee = DEFAULT_CARD_FEE,
}: {
  retailCents: number;
  productType: string;
  /** The printer's price for this size, when known. Without it, making is estimated. */
  makingCents?: number | null;
  /** A designer's piece leaves its share to the designer. A house piece leaves it to the label. */
  storeKind?: "house" | "designer";
  /** The site's cut, in basis points. */
  houseBps?: number;
  /** The card fee in use, from the page's loader (the server reads it from settings). */
  cardFee?: CardFee;
}) {
  const titleId = useId();
  const [config, setConfig] = useState<Config | null>(null);

  useEffect(() => {
    let live = true;
    void getStudioConfig()
      .then((result) => {
        if (live) setConfig({ markup: result.markup, currency: result.currency });
      })
      .catch(() => {
        if (live) setConfig(null);
      });
    return () => {
      live = false;
    };
  }, []);

  if (!config || !(retailCents > 0)) return null;

  const estimate = splitRetail(retailCents, config.markup, cardFee);
  const exact = makingCents != null && makingCents > 0;
  const making = exact ? Math.min(retailCents, makingCents) : estimate.makingCents;
  const designer = storeKind === "designer";
  // The same split a sale records (lib/stores/pricing.ts), for one piece before shipping.
  const line = pieceSplit(retailCents, making, designer ? houseBps : 0, cardFee);
  const fee = line.cardFeeCents;
  const house = Math.max(0, line.houseCents);
  const left = line.makerCents;
  const split = { retailCents, makingCents: making, cardFeeCents: fee, leftCents: left };
  const leftLabel = designer ? "The designer" : "The label";
  const garment = productType.trim() ? productType.trim().toLowerCase() : "garment";

  return (
    <section aria-labelledby={titleId} className="border-2 border-ink bg-surface p-4 text-fg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="font-display text-sm tracking-wider uppercase">
          Where the money goes
        </h2>
        {exact ? null : (
          <span className="border-2 border-ink px-2 py-0.5 font-display text-[0.68rem] tracking-widest uppercase">
            Estimate
          </span>
        )}
      </div>
      <div className="mt-3">
        <SeamBar
          currency={config.currency}
          parts={[
            { key: "making", label: "Making it", cents: split.makingCents, tone: "ink" },
            { key: "fee", label: "The card fee", cents: split.cardFeeCents, tone: "hatch" },
            ...(house > 0
              ? [{ key: "house", label: "The site", cents: house, tone: "cross" as const }]
              : []),
            { key: "left", label: leftLabel, cents: split.leftCents, tone: "soft" },
          ]}
        />
      </div>
      <p className="mt-3 text-sm text-muted">
        {designer
          ? "Every sale records the designer's share. Payouts are not switched on yet, so it is owed, not paid."
          : "This is the label's own piece, so what is left goes to the label."}
      </p>
      <details className="mt-2 text-sm">
        <summary className="flex min-h-11 items-center font-display text-xs tracking-wider uppercase underline decoration-2 underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-fg">
          How we worked this out
        </summary>
        <dl className="grid gap-3 border-t-2 border-line pt-3 text-muted">
          <div>
            <dt className="font-bold text-fg">
              Making it, {exact ? "" : "about "}
              {formatMoney(split.makingCents, config.currency)}
            </dt>
            <dd>
              {exact
                ? `The blank ${garment} and the print, at the printer's price for this size today.`
                : `The blank ${garment} and the print. We do not have the exact bill for this piece, so this is the price divided by ${config.markup}, the studio markup today.`}
            </dd>
          </div>
          <div>
            <dt className="font-bold text-fg">
              The card fee, about {formatMoney(split.cardFeeCents, config.currency)}
            </dt>
            <dd>
              {bpsToPercent(cardFee.cardFeeBps)} percent plus {cardFee.cardFeeFixedCents} cents, a common rate
              for taking a card. The real fee can differ.
            </dd>
          </div>
          {house > 0 ? (
            <div>
              <dt className="font-bold text-fg">The site, {formatMoney(house, config.currency)}</dt>
              <dd>{bpsToPercent(houseBps)} percent of the price, the site's cut today.</dd>
            </div>
          ) : null}
          <div>
            <dt className="font-bold text-fg">
              {leftLabel}, {exact ? "" : "about "}
              {formatMoney(split.leftCents, config.currency)}
            </dt>
            <dd>
              The price of {formatMoney(split.retailCents, config.currency)} minus the parts above.
              Shipping is added at checkout and is not in this bar. The card fee on shipping
              comes out of this share too, usually a few cents.
            </dd>
          </div>
        </dl>
      </details>
    </section>
  );
}
