import { useState } from "react";
import { Button } from "@/components/ui/button";

/** The photo tab: Printful's photos of the piece, or the drawn mockup, and the button that makes them. */
export function PhotoView({
  photos,
  stale,
  drawn,
  busy,
  live,
  onMake,
}: {
  photos: { placement: string; url: string }[] | null;
  stale: boolean;
  drawn: string;
  busy: boolean;
  live: boolean;
  onMake: () => void;
}) {
  const [index, setIndex] = useState(0);
  const shown = photos?.[Math.min(index, (photos?.length ?? 1) - 1)];
  return (
    <div className="flex flex-col gap-3">
      {shown ? (
        <>
          <img
            src={shown.url}
            alt={`Printful photo of the piece, ${shown.placement.replace(/_/g, " ")}`}
            className="mx-auto max-h-[var(--stage-max-h)] w-full object-contain"
          />
          {photos && photos.length > 1 ? (
            <div className="flex flex-wrap justify-center gap-1.5">
              {photos.map((photo, at) => (
                <button
                  key={photo.url}
                  type="button"
                  aria-pressed={at === index}
                  onClick={() => setIndex(at)}
                  className={`size-14 overflow-hidden border-2 ${at === index ? "border-accent" : "border-line"}`}
                >
                  <img src={photo.url} alt={photo.placement} className="size-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
          <p className="text-center text-xs text-muted">Printful's own photo of this blank with your print files on it.</p>
        </>
      ) : drawn && !live ? (
        <>
          <img src={drawn} alt="Drawn mockup of the piece" className="mx-auto max-h-[var(--stage-max-h)] w-full object-contain" />
          <p className="text-center text-xs text-muted">
            A drawn preview. Printful's real photos switch on once the shop's Printful key is connected.
          </p>
        </>
      ) : (
        <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-center text-sm text-muted">
          {busy ? <span className="size-8 animate-spin rounded-full border-4 border-line border-t-accent" /> : null}
          <p>
            {busy
              ? live
                ? "Printful is shooting your piece."
                : "Drawing it."
              : live
                ? "See your piece in Printful's own product photos."
                : "See the drawn mockup."}
          </p>
        </div>
      )}
      {stale ? <p className="text-center text-sm text-amber">The design changed since these photos.</p> : null}
      <Button variant={shown && !stale ? "ghost" : "primary"} disabled={busy} onClick={onMake}>
        {busy ? "Working" : shown || drawn ? "Shoot it again" : live ? "Get real photos" : "Draw the mockup"}
      </Button>
    </div>
  );
}
