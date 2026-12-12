/**
 * A piece's mark: the one picture every surface shows for a piece and its maker. A house
 * brand shows its own mark, a designer shows their store logo, a store with no logo yet
 * gets a stitched monogram of its name, and the label's own pieces show the site's mark.
 *
 * Pure, so the browser and the server answer the same way.
 */
import { HOUSE_BRANDS, houseBrandByHandle, type PieceBrand } from "../brand/brand.ts";
import { PLATFORM } from "../brand/platform.ts";
import { contrastRatio } from "../contrast.ts";
import { HEX } from "../stores/look.ts";
import { COLOR, FONT } from "../tokens.ts";
import { cleanHandle } from "./handle.ts";
import { escapeXml } from "./xml.ts";

/** The first letter or number of the first two words that have one, in capitals. */
export function initials(name: string): string {
  const firsts: string[] = [];
  for (const word of String(name ?? "").split(/\s+/)) {
    const first = /[\p{L}\p{N}]/u.exec(word)?.[0];
    if (first) firsts.push([...first.toUpperCase()][0]);
    if (firsts.length === 2) break;
  }
  return firsts.join("");
}

/**
 * A woven label: the store's accent as the ground, a stitched border and the initials,
 * thread in whichever of night or paper reads better on the accent. 64 by 64, square.
 * Below 28 pixels the stitch drops out so the letters keep the room.
 */
export function monogramSvg({ name, accent }: { name: string; accent: string }): string {
  const ground = HEX.test(accent) ? accent.toLowerCase() : COLOR.accentDeco;
  const thread =
    contrastRatio(COLOR.night, ground) >= contrastRatio(COLOR.paper, ground)
      ? COLOR.night
      : COLOR.paper;
  const letters = initials(name);
  const size = letters.length > 1 ? 30 : 36;
  // Centres the capitals: the baseline sits a little over a third of the size below the middle.
  const baseline = Math.round((32 + size * 0.36) * 10) / 10;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">`,
    `<style>@media (max-width:27.9px){.stitch{display:none}}</style>`,
    `<rect width="64" height="64" fill="${escapeXml(ground)}"/>`,
    // A 1 unit dash with round caps shows as 3 on, 2 off: running stitches.
    `<rect class="stitch" x="4" y="4" width="56" height="56" fill="none" stroke="${escapeXml(thread)}" stroke-width="2" stroke-dasharray="1 4" stroke-linecap="round"/>`,
    `<text x="32" y="${baseline}" text-anchor="middle" fill="${escapeXml(thread)}" font-family="${escapeXml(FONT.svgDisplay)}" font-size="${size}" font-weight="800">${escapeXml(letters)}</text>`,
    `</svg>`,
  ].join("");
}

function svgHref(svg: string): string {
  // encodeURIComponent leaves apostrophes alone; isSafeMarkHref wants none raw.
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}`;
}

/** The mark for a piece's brand. Every surface asks this, so they all agree. */
export function pieceMark(brand: PieceBrand | null): string {
  if (!brand) return PLATFORM.mark;
  if (brand.mark) return brand.mark;
  if (!initials(brand.name)) return PLATFORM.mark;
  return svgHref(monogramSvg(brand));
}

/**
 * The mark and the ground it sits on: a house mark on its own card, anything else on
 * whatever the surface gives it (a logo on the light of the code; a monogram is its own tile).
 */
export function markTile(brand: PieceBrand | null): { href: string; ground: string | null } {
  const href = pieceMark(brand);
  return { href, ground: HOUSE_BRANDS.find((house) => house.mark === href)?.markGround ?? null };
}

/**
 * markTile for a place that only knows the maker's handle: a house mark on its card with
 * no request, anyone else's from /api/marks (which always answers with a picture).
 */
export function markTileForHandle(raw: string | undefined): { href: string; ground: string | null } {
  const handle = cleanHandle(raw);
  if (!handle) return markTile(null);
  const house = houseBrandByHandle(handle);
  if (house) return { href: house.mark, ground: house.markGround };
  return { href: `/api/marks/${encodeURIComponent(handle)}`, ground: null };
}

const RASTER = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const SVG_BASE64 = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/;
// Percent-encoded only: no quote, angle bracket, space or anything outside plain URL characters.
const SVG_ENCODED = /^data:image\/svg\+xml,[A-Za-z0-9%\-._~!$&()*+,;=:@/?]*$/;
// A path on this site: one slash, then not a second one or a backslash, and nothing that
// could end an attribute or hide a different address.
const PATH = /^\/(?![/\\])[^"'`<>\\\s\p{Cc}]+$/u;

/** True only for picture data URLs and paths on this site, matched over the whole string. */
export function isSafeMarkHref(href: string): boolean {
  if (typeof href !== "string") return false;
  return RASTER.test(href) || SVG_BASE64.test(href) || SVG_ENCODED.test(href) || PATH.test(href);
}
