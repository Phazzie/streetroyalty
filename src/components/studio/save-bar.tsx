import { useEffect, useState } from "react";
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

  // A new note starts as one line again.
  useEffect(() => setOpen(false), [note]);

  function press(which: Pressed, run: () => Promise<unknown>) {
    setPressed(which);
    void run();
  }
  const label = (which: Pressed, idle: string, working: string) => (busy && pressed === which ? working : idle);

  return (
    <section
      aria-label="Save and publish"
      className="sticky bottom-0 z-20 order-last -mx-4 border-t-2 border-ink bg-surface px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        disabled={!note}
        className="mb-2 flex min-h-6 w-full items-start gap-2 text-left text-sm disabled:cursor-default"
      >
        <span
          aria-hidden
          className={`mt-1.5 size-2 shrink-0 ${busy ? "animate-pulse bg-accent" : note ? "bg-fg" : "bg-line"}`}
        />
        <span role="status" title={note || undefined} className={`min-w-0 flex-1 ${open ? "line-clamp-3" : "truncate"} ${note ? "text-fg" : "text-muted"}`}>
          {note || "Save keeps it to yourself. Publish puts it on the rack."}
        </span>
      </button>
      <div className={`grid gap-2 ${landed ? "grid-cols-2" : "grid-cols-3"}`}>
        <Button variant="ghost" className="min-h-11 px-2 text-sm" disabled={busy} onClick={() => press("save", onSave)}>
          {label("save", "Save", "Saving…")}
        </Button>
        {landed ? null : (
          <Button className="min-h-11 px-2 text-sm" disabled={busy} onClick={() => press("publish", onPublish)}>
            {label("publish", "Publish", "Publishing…")}
          </Button>
        )}
        <Button variant="ghost" className="min-h-11 px-2 text-sm" disabled={busy} onClick={() => press("cart", onCart)}>
          {label("cart", "Add to cart", "Adding…")}
        </Button>
      </div>
    </section>
  );
}
