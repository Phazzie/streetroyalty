/**
 * Chey Society, Cheyenne's line, as a house kit. Its mark ships with the site. The house
 * brand list in ../brand.ts reads from here.
 */
import { CHEY_MAKER } from "../../label/launch.ts";
import type { BrandKit } from "../kit.ts";

export const CHEY_KIT = {
  version: 1,
  id: "chey-society",
  name: CHEY_MAKER.name,
  handle: CHEY_MAKER.handle,
  marks: { primary: "/chey/chy-eye.svg" },
  palette: {
    ground: "#0a0a0b",
    ink: "#f2ece4",
    // The decoration red. Type in red uses accentText on dark, the paper red on bone.
    accent: "#e0182d",
    accentText: "#ff3b4f",
    extra: [
      { name: "Fill red", hex: "#d01229" },
      { name: "Red on paper", hex: "#c40f27" },
      { name: "Wine", hex: "#4a0d1a" },
    ],
  },
  garmentColors: [],
  // Her page sets every second word in Instrument Serif italic, the store menu's serif.
  type: { display: "loud", body: "serif" },
  voice: { tagline: CHEY_MAKER.bio, avoidWords: [] },
  rules: { markSpots: [] },
  // Off-menu ground above (#0a0a0b); night is the nearest menu ground, for a store page.
  store: { ground: "night", awning: "pieces", banner: "", lead: [] },
  front: "poster",
  house: { makerId: CHEY_MAKER.id, markGround: "#4a0d1a" },
} as const satisfies BrandKit;
