import { useEffect, useState } from "react";
import { SignInCall } from "@/components/ai/sign-in-call";
import { WornPreview } from "@/components/studio/art-tools";
import { AopStage } from "@/components/studio/aop-stage";
import { DesignStage, type StageView } from "@/components/studio/design-stage";
import { PhotoView } from "@/components/studio/photo-view";
import { Note } from "@/components/studio/shell";
import type { Studio } from "@/components/studio/use-studio";

/**
 * The piece itself, in the middle of the desktop studio: the view tabs, undo and redo,
 * the stage (design, photos or worn), the studio's note, and the print spots.
 */
export function StagePanel({ studio }: { studio: Studio }) {
  const { design, blank, status, actions, photos, tab, setTab, spots } = studio;
  const { placement, layers, selected, setSelected, switchSpot, undo, redo, canUndo, canRedo, arm } = design;
  const { product, variant, area, aop, placementTitle, garment, setGarment } = blank;
  const { note, setNote, busy, needSignIn } = status;
  const { photoReady, photoBusy, mockupUrl, exportPrint, onPhotos, photosCurrent } = photos;
  const [view, setView] = useState<StageView>("garment");
  // A phone has little room: it opens on the print area itself, big enough to work on.
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 639px)").matches) setView("flat");
  }, []);
  const [pinned, setPinned] = useState(true);

  return (
    <section
      className={`studio-card order-1 border-2 border-ink bg-surface lg:order-none ${pinned ? "max-lg:sticky max-lg:top-16 max-lg:z-30 max-lg:shadow-[0_10px_24px_-12px_rgba(0,0,0,0.9)]" : ""}`}
      aria-label="Your piece"
    >
      <h2 className="sr-only">{product ? product.name : "Loading the rack"}</h2>
      <div className="flex items-center gap-1 border-b-2 border-line p-2 sm:gap-1.5">
        <div className="flex gap-1" role="tablist" aria-label="View">
          {(
            [
              ["design", "Design", "Design"],
              ["photo", photoReady && !aop ? "Real photo" : "Mockup", photoReady && !aop ? "Photo" : "Mockup"],
              ["worn", "On a person", "Worn"],
            ] as const
          ).map(([id, label, short]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setTab(id);
                if (id === "photo" && !photosCurrent && !mockupUrl && !photoBusy && !busy) void onPhotos();
              }}
              className={`min-h-9 border-2 px-2 font-display text-[0.62rem] tracking-[0.06em] uppercase sm:px-2.5 sm:tracking-[0.12em] ${tab === id ? "border-ink bg-accent text-accent-fg" : "border-line bg-surface text-fg hover:border-ink"}`}
            >
              <span className="sm:hidden">{short}</span>
              <span className="max-sm:hidden">{label}</span>
            </button>
          ))}
        </div>
        {tab === "design" && !aop ? (
          <div className="ml-auto flex items-center gap-1">
            <IconButton label="Undo" keys="Ctrl+Z" disabled={!canUndo} onClick={undo} path="M6 4L2 8l4 4M2 8h8a4 4 0 0 1 0 8" />
            <IconButton label="Redo" keys="Ctrl+Shift+Z" disabled={!canRedo} onClick={redo} path="M10 4l4 4-4 4M14 8H6a4 4 0 0 0 0 8" />
            <IconButton
              label={view === "garment" ? "Zoom to the print area" : "Show the whole garment"}
              pressed={view === "flat"}
              onClick={() => setView(view === "garment" ? "flat" : "garment")}
              path={view === "garment" ? "M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" : "M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4"}
            />
          </div>
        ) : null}
      </div>
      <div className="p-2 [--stage-max-h:34dvh] sm:p-3 sm:[--stage-max-h:46dvh] lg:[--stage-max-h:min(74vh,46rem)]">
        {tab === "design" ? (
          aop && garment ? (
            <AopStage
              garment={garment}
              label={layers.find((layer) => layer.type === "text")?.text}
              onChange={(next) => {
                arm();
                setGarment(next);
              }}
            />
          ) : (
            <>
              <DesignStage
                layers={layers}
                selected={selected}
                area={area}
                colorHex={variant?.colorHex ?? "#141414"}
                productType={product?.type ?? "T-Shirt"}
                placement={placement}
                view={view}
                softIds={studio.check.softIds}
                onSelect={(id) => {
                  arm();
                  setSelected(id);
                }}
                onPatch={(id, patch) => {
                  arm();
                  actions.patchLayer(id, patch);
                }}
                onOpen={(id) => {
                  setSelected(id);
                  window.setTimeout(() => actions.textRef.current?.focus(), 30);
                }}
              />
              <p className={`mt-2 text-center text-xs text-muted ${pinned ? "max-sm:hidden" : ""}`}>
                {placementTitle} print area {area.widthIn}" × {area.heightIn}".
                <span className="max-sm:hidden"> Drag to move, corners to resize, the knob to turn. Arrow keys nudge.</span>
                <span className="sm:hidden"> Drag, pinch, or use the corners.</span>
              </p>
            </>
          )
        ) : tab === "photo" ? (
          <PhotoView
            photos={photos.photos}
            stale={photos.photosStale}
            drawn={mockupUrl}
            busy={photoBusy || busy}
            live={photoReady && !aop}
            onMake={() => void onPhotos()}
          />
        ) : (
          <WornPreview
            ready={Boolean(product && variant) && layers.length > 0 && !busy}
            exportPrint={exportPrint}
            colorHex={variant?.colorHex ?? "#141414"}
            colorName={variant?.color ?? "black"}
            productType={product?.type ?? "T-Shirt"}
            productName={product?.name}
            placement={placement}
            garment={aop && garment?.templateId === product?.aopTemplateId ? garment : null}
            onNote={setNote}
          />
        )}
        {note ? (
          <div className="mt-2">
            <Note>{note}</Note>
          </div>
        ) : null}
        {needSignIn ? (
          <div className="mt-2">
            <SignInCall>Sign in to save, publish or buy. Your design stays right here.</SignInCall>
          </div>
        ) : null}
      </div>
      {product && !aop ? (
        <div className="flex gap-1.5 overflow-x-auto border-t-2 border-line p-2 no-scrollbar" role="group" aria-label="Print spots">
          {product.placements.map((item) => {
            const inked = spots.some((spot) => spot.placement === item.placement);
            return (
              <button
                key={item.placement}
                type="button"
                aria-pressed={placement === item.placement}
                aria-label={inked ? `${item.title}, has art` : item.title}
                onClick={() => {
                  arm();
                  switchSpot(item.placement);
                  setTab("design");
                }}
                className={`min-h-9 shrink-0 border-2 px-2.5 font-display text-[0.66rem] tracking-[0.12em] uppercase ${placement === item.placement ? "border-ink bg-accent text-accent-fg" : "border-line bg-surface text-fg hover:border-ink"}`}
              >
                {item.title}
                {inked ? <span aria-hidden="true"> ●</span> : null}
              </button>
            );
          })}
          <span className="ml-auto lg:hidden">
            <IconButton
              label={pinned ? "Let the canvas scroll away" : "Keep the canvas on screen"}
              pressed={pinned}
              onClick={() => setPinned(!pinned)}
              path="M8 10v5M4 10h8M5 10l1-7h4l1 7"
            />
          </span>
        </div>
      ) : null}
    </section>
  );
}

function IconButton({
  label,
  path,
  onClick,
  disabled,
  pressed,
  keys,
}: {
  label: string;
  path: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  keys?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={keys ? `${label} (${keys})` : label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-8 items-center justify-center border-2 border-line sm:size-9 bg-surface hover:border-ink disabled:opacity-30 ${pressed ? "border-accent" : ""}`}
    >
      <svg viewBox="0 0 16 18" className="size-4" aria-hidden="true">
        <path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
