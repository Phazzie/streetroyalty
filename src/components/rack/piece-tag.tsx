import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { QrFigure } from "@/components/tag/qr-figure";
import { tagUrl } from "@/lib/qr";
import { markTileForHandle } from "@/lib/qr/brand-mark";
import { cleanHandle } from "@/lib/qr/handle";

/**
 * "Scan the fit" on a piece's page: a small tag with the maker's mark in it that opens
 * this same page, and the way in to the full tag, the story card and the code on its own.
 */
export function PieceTag({
  slug,
  title,
  makerHandle,
}: {
  slug: string;
  title: string;
  makerHandle?: string;
}) {
  // The link needs the address the page is being read at, which only the browser knows.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const handle = cleanHandle(makerHandle);
  // The rack's piece carries no brand, so the mark comes by handle.
  const mark = markTileForHandle(handle);

  return (
    <section
      aria-label="Scan the fit"
      className="mt-6 flex items-center gap-4 border-2 border-ink bg-surface p-3"
    >
      <div className="grid w-28 flex-none place-items-center border-2 border-ink bg-tag-paper text-tag-ink sm:w-36">
        {origin ? (
          <QrFigure
            url={tagUrl(origin, slug)}
            label={`Code that opens ${title} on the rack`}
            mark={mark}
            className="w-full"
          />
        ) : (
          <div className="grid aspect-square w-full place-items-center">
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center"
              style={{ background: mark.ground ?? undefined }}
            >
              <img src={mark.href} alt="" width={36} height={36} className="size-9 object-contain" />
            </span>
          </div>
        )}
      </div>
      <div className="min-w-0">
        <h2 className="font-display text-lg leading-tight uppercase">Scan the fit</h2>
        <p className="mt-1 text-sm text-muted">
          This piece has its own hang tag. Hang it on the piece or post it, and whoever scans it
          lands here.
        </p>
        <Link
          to="/tag/$slug"
          params={{ slug }}
          search={handle ? { m: handle } : {}}
          className="chip chip-on mt-3"
        >
          Get the tag
        </Link>
      </div>
    </section>
  );
}
