import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { houseBrandByHandle } from "@/lib/brand/brand";
import { LABEL_MAKER } from "@/lib/label/launch";
import { markTile } from "@/lib/qr/brand-mark";

const CARD = "inline-grid shrink-0 place-items-center overflow-hidden border-2 border-ink";

/** A mark that ships with the site, on its own card. */
function ShippedMark({
  href,
  ground,
  size,
  className,
}: {
  href: string;
  ground: string | null;
  size: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-mark="shipped"
      className={cn(CARD, !ground && "bg-night", className)}
      style={{ width: size, height: size, background: ground ?? undefined }}
    >
      <img src={href} alt="" width={size * 0.82} height={size * 0.55} />
    </span>
  );
}

/**
 * A maker's mark on its card: a house brand's own mark, a designer's store logo, or the
 * stitched monogram of their brand name until they upload one. Decorative: the maker's
 * name is always written beside it. The label's own shop, and no handle at all, show the
 * site's mark.
 */
export function MakerCrown({
  handle,
  size = 40,
  className,
}: {
  handle: string;
  size?: number;
  className?: string;
}) {
  const house = handle ? houseBrandByHandle(handle) : null;
  if (house) {
    return (
      <ShippedMark href={house.mark} ground={house.markGround} size={size} className={className} />
    );
  }
  if (!handle || handle.trim().toLowerCase() === LABEL_MAKER.handle) {
    const site = markTile(null);
    return <ShippedMark href={site.href} ground={site.ground} size={size} className={className} />;
  }
  return <FetchedMark key={handle} handle={handle} size={size} className={className} />;
}

/** Everyone else's mark comes from /api/marks, which always answers with a picture. */
function FetchedMark({
  handle,
  size,
  className,
}: {
  handle: string;
  size: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  // The picture goes in once the page is awake: one that failed before then would never
  // fire onError, and would stay broken. The card holds the space until then.
  const [awake, setAwake] = useState(false);
  useEffect(() => setAwake(true), []);

  if (failed) {
    const site = markTile(null);
    return <ShippedMark href={site.href} ground={site.ground} size={size} className={className} />;
  }
  // The border is 2px a side; the picture fills the rest. A logo sits on paper; the
  // monogram covers the card.
  const inner = Math.max(0, size - 4);
  return (
    <span
      aria-hidden="true"
      data-mark="maker"
      className={cn(CARD, "bg-paper", className)}
      style={{ width: size, height: size }}
    >
      {awake ? (
        <img
          src={`/api/marks/${encodeURIComponent(handle)}`}
          alt=""
          width={inner}
          height={inner}
          loading="lazy"
          decoding="async"
          className="block object-contain"
          style={{ width: inner, height: inner }}
          onError={() => setFailed(true)}
        />
      ) : null}
    </span>
  );
}
