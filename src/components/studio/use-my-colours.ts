import { createContext, useContext } from "react";
import { INKS } from "@/lib/studio/inks";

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
export const TODAY: MyColours = {
  inks: INKS,
  garments: [],
  showAll: true,
  setShowAll: () => {},
  hasInks: false,
  hasGarments: false,
};

export const MyColoursContext = createContext<MyColours>(TODAY);

/** The brand's colours and the piece's All colours switch, from MyColoursProvider (my-colours.tsx). */
export function useMyColours(): MyColours {
  return useContext(MyColoursContext);
}
