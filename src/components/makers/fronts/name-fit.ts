/**
 * A store's name on the poster never breaks inside a word. The server guesses a size per
 * half (nameFit); after layout this checks each word against the line and steps a half down
 * until none is wider. No React import beyond the hook, so a real browser can test it alone.
 */
import { useLayoutEffect, useRef } from "react";

/**
 * After layout, steps each half of a store's name down until no word in it is wider than
 * the line, so a name never breaks inside a word. It starts again from the server's guess
 * on every check, so a name that already fits is never touched.
 */
export function fitName(h1: HTMLElement): void {
  const width = h1.clientWidth;
  for (const half of h1.querySelectorAll<HTMLElement>("[data-name-size]")) {
    half.style.fontSize = half.dataset.nameSize ?? "";
    const words = [...half.querySelectorAll<HTMLElement>("[data-name-word]")];
    const wide = () => words.some((word) => word.getBoundingClientRect().width > width + 0.5);
    let size = Number.parseFloat(getComputedStyle(half).fontSize);
    for (let step = 0; step < 60 && size > 8 && wide(); step++) {
      size *= 0.95;
      half.style.fontSize = `${size}px`;
    }
  }
}

/**
 * Runs fitName on mount, when the name or its sizes change, when the line changes width,
 * and when web fonts arrive. The name itself is a dependency: a longer name can get the
 * same size guess (the guess stops shrinking at twelve letters) and still need a refit.
 * Off when there are no sizes to fit (Chey's page sets her own).
 */
export function useNameFit(first: string | undefined, last: string | undefined, name: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const h1 = ref.current;
    if (first === undefined || !h1) return;
    fitName(h1);
    let width = h1.clientWidth;
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitName(h1));
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            // Its own height changes as it fits; only a new width means a new check.
            if (h1.clientWidth === width) return;
            width = h1.clientWidth;
            again();
          });
    observer?.observe(h1);
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    fonts?.addEventListener?.("loadingdone", again);
    return () => {
      observer?.disconnect();
      fonts?.removeEventListener?.("loadingdone", again);
      cancelAnimationFrame(frame);
    };
  }, [first, last, name]);
  return ref;
}
