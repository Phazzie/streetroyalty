/**
 * The site itself as a house kit. Today the site carries Chey Society's name. PLATFORM in
 * ../platform.ts reads from here, so the site can be renamed in one place.
 */
import type { BrandKit } from "../kit.ts";

export const PLATFORM_KIT = {
  version: 1,
  id: "platform",
  name: "Chey Society",
  // The site has no shop of its own, so no handle.
  handle: "",
  /** The mark shown when a piece has no brand of its own. */
  marks: { primary: "/chey/chy-eye.svg" },
  palette: {
    ground: "#0a0a0b",
    ink: "#f2ece4",
    // The fill red (bone type on it). Type in red uses accentText.
    accent: "#d01229",
    accentText: "#ff3b4f",
    line: "#2a2a2e",
    extra: [],
  },
  garmentColors: [],
  type: { display: "loud", body: "loud" },
  voice: { tagline: "Black. Red. Made when you order it.", avoidWords: [] },
  rules: { markSpots: [] },
  // Off-menu ground above (#0a0a0b); night is the nearest menu ground, for a store page.
  store: { ground: "night", awning: "pieces", banner: "", lead: [] },
  front: "poster",
  site: {
    /** Under an app icon on a phone. */
    shortName: "Chey",
    /** The phone's browser bar. */
    themeColor: "#0a0a0b",
    /** The shop's inbox, chosen by the owner on 2026-11-26. SHOP_EMAIL overrides it. */
    contactEmail: "chey@cheysociety.com",
  },
  // The label (LABEL_MAKER in src/lib/label/launch.ts) is the site's own shop. Written out,
  // not imported: every page loads this file, and launch.ts carries the launch art.
  house: { makerId: "label-street-royalty", markGround: "#0a0a0b" },
} as const satisfies BrandKit;
