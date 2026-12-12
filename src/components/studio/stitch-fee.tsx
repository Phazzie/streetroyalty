import { useId } from "react";
import type { Studio } from "@/components/studio/use-studio";
import { STITCH_FEE_CENTS_PER_SPOT } from "@/lib/pod/embroidery";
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
  return (
    <div data-stitch-fee className={`border-2 border-ink bg-sunk p-3 text-sm text-fg ${className}`}>
      <p id={`${id}-say`}>
        <span className="font-bold">Stitched pieces:</span> Printful turns each stitched spot into a stitch file once,
        for up to {formatMoney(STITCH_FEE_CENTS_PER_SPOT)} a spot (this piece: up to {formatMoney(quote)}). It comes out
        of what you earn from this piece, starting with the first sale, until it is covered. Nothing is charged until
        someone buys it.
      </p>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 font-bold">
        <input
          type="checkbox"
          aria-describedby={`${id}-say`}
          checked={agreedFeeCents === quote}
          onChange={(event) => setAgreedFeeCents(event.target.checked ? quote : 0)}
          className="size-5 shrink-0 accent-accent"
        />
        <span>Take {formatMoney(quote)} from what this piece earns</span>
      </label>
    </div>
  );
}
