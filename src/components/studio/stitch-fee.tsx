import { useId } from "react";
import type { Studio } from "@/components/studio/use-studio";
import { STITCH_FEE_CENTS_PER_SPOT, STITCH_FEE_RATE } from "@/lib/pod/embroidery";
import { formatMoney } from "@/lib/pod/money";

/**
 * Printful's one-time stitch file fee, said before a stitched piece is published, with the
 * tick that agrees it comes out of what the piece earns. Nothing on a printed piece. A
 * Publish pressed without the tick brings it into view (use-save.ts, showStitchFee).
 */
export function StitchFee({ studio, className = "" }: { studio: Studio; className?: string }) {
  const { stitchFeeCents: quote, agreedFeeCents, setAgreedFeeCents } = studio.keep;
  const id = useId();
  if (!(quote > 0)) return null;
  const spots = Math.round(quote / STITCH_FEE_CENTS_PER_SPOT);
  return (
    <div data-stitch-fee className={`border-2 border-ink bg-sunk p-3 text-sm text-fg ${className}`}>
      <p id={`${id}-say`}>
        <span className="font-bold">Stitch file fee:</span> Printful charges {STITCH_FEE_RATE}. This piece has{" "}
        {spots === 1 ? "1 stitched spot" : `${spots} stitched spots`}; a file you already agreed to isn&rsquo;t charged
        again, and new art is a new file. It comes out of what you earn from this piece, starting with the first sale,
        until it is covered. Nothing is charged until someone buys it.
      </p>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 font-bold">
        <input
          type="checkbox"
          aria-describedby={`${id}-say`}
          checked={agreedFeeCents === quote}
          onChange={(event) => setAgreedFeeCents(event.target.checked ? quote : 0)}
          className="size-5 shrink-0 accent-accent"
        />
        <span>Take {formatMoney(STITCH_FEE_CENTS_PER_SPOT)} per new file from what this piece earns</span>
      </label>
    </div>
  );
}
