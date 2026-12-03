import { useEffect, useRef } from "react";
import type { Studio } from "@/components/studio/use-studio";
import { landedTitle, landingOps, type StudioStart } from "@/lib/studio/ideas";

/**
 * Puts the look picked on the start screen on the fresh piece, once its blank is open:
 * the card's colour, spot, words and stamps as one undo step, then a logo as a picture
 * (picked, so its Clean it up card is right there), and the look's name.
 */
export function useStartLanding(studio: Studio, start: StudioStart | null) {
  const landed = useRef(false);
  const latest = useRef(studio);
  latest.current = studio;
  const ready = studio.chat.ready;

  useEffect(() => {
    if (!start || landed.current || !ready) return;
    landed.current = true;
    void (async () => {
      const now = latest.current;
      await now.chat.applyDesignOps(landingOps(start));
      if (start.kind === "logo") latest.current.actions.addArt(start.src, start.src);
      latest.current.keep.setTitle(landedTitle(start));
    })();
  }, [ready, start]);
}
