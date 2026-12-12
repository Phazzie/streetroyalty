import { useEffect, useRef, useState, type RefObject } from "react";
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
  const bar = useRef<HTMLElement>(null);

  // A new note starts as one line again.
  useEffect(() => setOpen(false), [note]);
  useScrollRoom(bar);

  function press(which: Pressed, run: () => Promise<unknown>) {
    setPressed(which);
    void run();
  }
  const label = (which: Pressed, idle: string, working: string) => (busy && pressed === which ? working : idle);
  const button = "h-11 min-h-11 px-2 text-sm";

  return (
    <section
      ref={bar}
      aria-label="Save and publish"
      className="sticky bottom-0 z-20 order-last -mx-4 border-t-2 border-ink bg-surface px-3 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        disabled={!note}
        className="mb-1.5 flex min-h-6 w-full items-start gap-2 text-left font-sans text-sm leading-6 disabled:cursor-default"
      >
        <span
          aria-hidden
          className={`mt-2 size-2 shrink-0 ${busy ? "animate-pulse bg-accent" : note ? "bg-fg" : "bg-line"}`}
        />
        <span
          role="status"
          title={note || undefined}
          className={`min-w-0 flex-1 ${open ? "line-clamp-3" : "truncate"} ${note ? "text-fg" : "text-muted"}`}
        >
          {note || "Save keeps it to yourself. Publish puts it on the rack."}
        </span>
      </button>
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
