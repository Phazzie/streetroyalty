import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import type { Studio } from "@/components/studio/use-studio";

type Pressed = "save" | "publish" | "cart";

/**
 * Save, Publish and Add to cart pinned to the bottom of a phone, with the studio's latest
 * note above them, so a failed save says why right where it was tapped. Phones only: on a
 * laptop the Keep it panel has the same buttons in view. A landed look keeps its own
 * "Publish it" above the piece, so the bar leaves Publish out there.
 */
export function SaveBar({ studio, landed = false }: { studio: Studio; landed?: boolean }) {
  const { onSave, onPublish, onCart } = studio.keep;
  const { busy, note } = studio.status;
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [open, setOpen] = useState(false);
  // Whether the note runs past one line, so More is worth offering.
  const [long, setLong] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const noteId = useId();

  // A new note starts as one line again.
  useEffect(() => setOpen(false), [note]);
  useEffect(() => {
    const element = line.current;
    if (element && !open) setLong(element.scrollWidth > element.clientWidth);
  }, [note, open]);
  useScrollRoom(bar);

  function press(which: Pressed, run: () => Promise<unknown>) {
    setPressed(which);
    void run().finally(() => setPressed(null));
  }
  const label = (which: Pressed, idle: string, working: string) => (busy && pressed === which ? working : idle);
  const button = "h-11 min-h-11 px-2 text-sm";

  return (
    <section
      ref={bar}
      aria-label="Save and publish"
      className="sticky bottom-0 z-20 order-last -mx-4 border-t-2 border-ink bg-surface px-3 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden"
    >
      <div className="mb-1.5 flex min-h-6 items-start gap-2 font-sans text-sm leading-6">
        <span
          aria-hidden
          className={`mt-2 size-2 shrink-0 ${busy ? "animate-pulse bg-accent" : note ? "bg-fg" : "bg-line"}`}
        />
        {/* Not a live region: the stage's note says the same, and screen readers hear that one. */}
        <p
          ref={line}
          id={noteId}
          data-save-bar-note
          title={note || undefined}
          onClick={() => long && setOpen((value) => !value)}
          className={`min-w-0 flex-1 ${open ? "whitespace-normal" : "truncate"} ${note ? "text-fg" : "text-muted"}`}
        >
          {note || "Save keeps it to yourself. Publish puts it on the rack."}
        </p>
        {long ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={noteId}
            onClick={() => setOpen((value) => !value)}
            className="-my-2 -mr-1 shrink-0 px-2 py-2 text-xs tracking-wide text-muted uppercase underline underline-offset-4"
          >
            {open ? "Less" : "More"}
          </button>
        ) : null}
      </div>
      <div className={`grid gap-2 ${landed ? "grid-cols-2" : "grid-cols-3"}`}>
        <Button variant="ghost" className={button} disabled={busy} onClick={() => press("save", onSave)}>
          {label("save", "Save", "Saving…")}
        </Button>
        {landed ? null : (
          <Button className={button} disabled={busy} onClick={() => press("publish", onPublish)}>
            {label("publish", "Publish", "Publishing…")}
          </Button>
        )}
        <Button variant="ghost" className={button} disabled={busy} onClick={() => press("cart", onCart)}>
          {label("cart", "Add to cart", "Adding…")}
        </Button>
      </div>
    </section>
  );
}

/**
 * Keeps the page's scroll padding as tall as the bar, so a field the keyboard or a jump
 * brings into view lands above the bar, not under it. Nothing on a laptop, where the bar
 * is hidden and measures zero.
 */
function useScrollRoom(bar: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = bar.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const before = root.style.scrollPaddingBottom;
    const fit = () => {
      root.style.scrollPaddingBottom = element.offsetHeight ? `${element.offsetHeight}px` : before;
    };
    const watch = new ResizeObserver(fit);
    watch.observe(element);
    fit();
    return () => {
      watch.disconnect();
      root.style.scrollPaddingBottom = before;
    };
  }, [bar]);
}
