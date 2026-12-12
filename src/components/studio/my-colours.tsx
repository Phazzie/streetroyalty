import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { INKS } from "@/lib/studio/inks";
import type { KitColours } from "@/lib/studio/studio-kit";

type Choice = "brand" | "all";

export type MyColours = {
  /** The brand's inks, or the studio's list when the brand picked none. */
  inks: readonly { name: string; hex: string }[];
  /** Garment colour codes the brand picked. Empty means every colour. */
  garments: readonly string[];
  showAll: boolean;
  setShowAll: (showAll: boolean) => void;
  hasInks: boolean;
  hasGarments: boolean;
};

// No provider, or no brand colours: today's studio, every ink, no switch.
const TODAY: MyColours = {
  inks: INKS,
  garments: [],
  showAll: true,
  setShowAll: () => {},
  hasInks: false,
  hasGarments: false,
};

const MyColoursContext = createContext<MyColours>(TODAY);

/** Where this browser keeps a piece's All colours switch. Nothing personal. */
const key = (designId: string) => `sr-colours:${designId}`;

function readChoice(designId: string): Choice | null {
  try {
    const stored = window.localStorage.getItem(key(designId));
    return stored === "all" || stored === "brand" ? stored : null;
  } catch {
    return null;
  }
}

function writeChoice(designId: string, choice: Choice): void {
  try {
    window.localStorage.setItem(key(designId), choice);
  } catch {
    // A private tab may refuse storage. The switch then lasts as long as the page.
  }
}

/**
 * The brand's colours for the studio's pickers, and one All colours switch per piece for
 * inks and garments together. It opens on the brand's colours and is remembered on this
 * device. A new piece keeps it in memory until its first save gives it an id.
 */
export function MyColoursProvider({
  colours,
  designId,
  children,
}: {
  colours: KitColours | undefined;
  designId: string;
  children: ReactNode;
}) {
  const hasInks = (colours?.inks.length ?? 0) > 0;
  const hasGarments = (colours?.garments.length ?? 0) > 0;
  const hasBrand = hasInks || hasGarments;
  const [choice, setChoice] = useState<Choice>("brand");
  const choiceNow = useRef(choice);
  choiceNow.current = choice;
  const lastId = useRef(designId);

  useEffect(() => {
    const was = lastId.current;
    lastId.current = designId;
    if (!hasBrand || !designId) return;
    // A first save: the choice made on the new piece stays with it.
    if (!was) writeChoice(designId, choiceNow.current);
    else setChoice(readChoice(designId) ?? "brand");
  }, [designId, colours, hasBrand]);

  const value = useMemo<MyColours>(() => {
    if (!colours || !hasBrand) return TODAY;
    return {
      inks: hasInks ? colours.inks : INKS,
      garments: colours.garments,
      showAll: choice === "all",
      setShowAll: (showAll) => {
        const next: Choice = showAll ? "all" : "brand";
        setChoice(next);
        if (designId) writeChoice(designId, next);
      },
      hasInks,
      hasGarments,
    };
  }, [colours, hasBrand, hasInks, hasGarments, choice, designId]);

  return <MyColoursContext.Provider value={value}>{children}</MyColoursContext.Provider>;
}

// The hook sits with its provider; a hot reload of this file reloads the studio, which is fine.
// eslint-disable-next-line react-refresh/only-export-components
export function useMyColours(): MyColours {
  return useContext(MyColoursContext);
}

/** The switch between the brand's colours and every colour. Shows only for a brand with colours. */
export function AllColoursChip() {
  const { showAll, setShowAll, hasInks, hasGarments } = useMyColours();
  if (!hasInks && !hasGarments) return null;
  return (
    <button
      type="button"
      aria-pressed={showAll}
      onClick={() => setShowAll(!showAll)}
      className={`chip text-sm ${showAll ? "chip-on" : ""}`}
    >
      All colours
    </button>
  );
}
