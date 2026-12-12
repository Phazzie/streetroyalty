import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { encodeQr, qrSvg, type QrMark } from "@/lib/qr";
import { COLOR } from "@/lib/tokens";

/**
 * The tag's code for a link, drawn inline so it stays sharp on screen and on paper. `mark`
 * puts the brand's mark in the middle (markTile in src/lib/qr/brand-mark.ts).
 */
export function QrFigure({
  url,
  label,
  stitched = true,
  dark = COLOR.tagInk,
  light = COLOR.tagPaper,
  mark,
  className,
}: {
  url: string;
  label: string;
  stitched?: boolean;
  dark?: string;
  light?: string;
  mark?: QrMark;
  className?: string;
}) {
  // Callers build the mark fresh each render; its values are what matter.
  const href = mark?.href;
  const ground = mark?.ground;
  const inset = mark?.inset;
  const marked = Boolean(mark);
  const svg = useMemo(() => {
    try {
      return qrSvg(encodeQr(url), {
        style: stitched ? "stitched" : "square",
        dark,
        light,
        title: label,
        mark: marked ? { href, ground, inset } : false,
      });
    } catch {
      return "";
    }
  }, [url, label, stitched, dark, light, marked, href, ground, inset]);

  if (!svg)
    return <div className={className} role="img" aria-label="The link is too long for a tag" />;
  return (
    <div
      className={cn("[&>svg]:block [&>svg]:h-auto [&>svg]:w-full", className)}
      // The code holds the site's own address, which differs between two copies of the
      // site, so the picture check (scripts/visual-diff.mjs) blanks it.
      data-visual-mask=""
      // The string comes from qrSvg, which escapes everything it is given.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
