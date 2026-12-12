/**
 * The site itself, as opposed to the brands that sell on it. Page titles, the footer,
 * the install name and the emails the shop sends all read from here, so the site can be
 * renamed in one place. Today the site carries Chey Society's name.
 *
 * The drawn logo in the header and footer is artwork (src/components/chey/wordmark.tsx),
 * so a new name here also needs new artwork there. The values live in the site's kit
 * (./kits/platform.ts); this keeps the names every reader already uses.
 */
import { PLATFORM_KIT } from "./kits/platform.ts";

export const PLATFORM = {
  name: PLATFORM_KIT.name,
  shortName: PLATFORM_KIT.site.shortName,
  tagline: PLATFORM_KIT.voice.tagline,
  themeColor: PLATFORM_KIT.site.themeColor,
  mark: PLATFORM_KIT.marks.primary,
  contactEmail: PLATFORM_KIT.site.contactEmail,
} as const;

/** "Contact · Chey Society". */
export function pageTitle(page: string): string {
  return `${page} · ${PLATFORM.name}`;
}
