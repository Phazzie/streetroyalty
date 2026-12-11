/**
 * The site itself, as opposed to the brands that sell on it. Page titles, the footer,
 * the install name and the emails the shop sends all read from here, so the site can be
 * renamed in one place. Today the site carries Chey Society's name.
 *
 * The drawn logo in the header and footer is artwork (src/components/chey/wordmark.tsx),
 * so a new name here also needs new artwork there. The brand kit moves it here.
 */
export const PLATFORM = {
  name: "Chey Society",
  /** Under an app icon on a phone. */
  shortName: "Chey",
  tagline: "Black. Red. Made when you order it.",
  /** The phone's browser bar. */
  themeColor: "#0a0a0b",
  /** The mark shown when a piece has no brand of its own. */
  mark: "/chey/chy-eye.svg",
  /** The shop's inbox, chosen by the owner on 2026-11-26. SHOP_EMAIL overrides it. */
  contactEmail: "chey@cheysociety.com",
} as const;

/** "Contact · Chey Society". */
export function pageTitle(page: string): string {
  return `${page} · ${PLATFORM.name}`;
}
