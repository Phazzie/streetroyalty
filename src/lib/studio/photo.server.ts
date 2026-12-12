/**
 * Real photo mockups from Printful's mockup generator, in sandbox or live.
 *
 * A mockup costs nothing and orders nothing, so the studio asks Printful for one
 * whenever the shop has a Printful key, even while orders still run in sandbox. Every
 * printed spot goes in one task, so the photos show the whole piece.
 */
import { createHmac } from "node:crypto";
import { getSql } from "../db.ts";
import { usageSalt } from "../ai/salt.ts";
import { isStitched, MIXED_LIVE, STITCHED } from "../pod/embroidery.ts";
import { houseBlank, houseBlankByPrintfulId, printfulVariantFor } from "../pod/house-blanks.ts";
import { createPrintfulProvider, type PhotoSet, type PrintfulProvider } from "../pod/printful.ts";
import type { CatalogProduct, PrintArea } from "../pod/types.ts";
import { fileUrl } from "./shared.server.ts";
import { isPublicHttpUrl } from "./validate.ts";
import { readPodMode, syncedPieces } from "../pod/index.ts";
import { FALLBACK, PublicError } from "../errors.ts";
import { safeEqualText } from "../pod/signature.ts";
import { assertPhotoAllowed, assertPhotoPollAllowed } from "./photo-limit.ts";

export type PhotoResult = {
  taskId: string;
  /** Proves the job is the caller's: the status check asks for it back. */
  ticket: string;
  status: PhotoSet["status"];
  photos: { placement: string; url: string }[];
};

/**
 * `at` is the moment the caps count under; tests pass their own clock. `mixed` is whether a
 * piece may be printed and stitched at once; it defaults to `MIXED_LIVE`, and only tests pass it.
 */
type Deps = { provider?: PrintfulProvider; at?: Date; mixed?: boolean };

const HOUR = 60 * 60 * 1000;

function ticketHash(userId: string, taskId: string, hour: number): string {
  return createHmac("sha256", usageSalt()).update(`photo|${userId}|${taskId}|${hour}`).digest("hex");
}

/**
 * `<hour issued>.<keyed hash of who asked, which job and that hour>`, so no row is needed
 * to check a poll, and a ticket stops working within two hours.
 */
export function photoTicket(userId: string, taskId: string, at: Date = new Date()): string {
  const hour = Math.floor(at.getTime() / HOUR);
  return `${hour}.${ticketHash(userId, taskId, hour)}`;
}

/** True for a ticket this person was given for this job in this hour or the one before. */
function ticketHolds(ticket: string, userId: string, taskId: string, at: Date): boolean {
  const [issued = "", hash = ""] = ticket.split(".");
  const hour = Number(issued);
  const age = Math.floor(at.getTime() / HOUR) - hour;
  if (!/^\d{1,10}$/.test(issued) || age < 0 || age > 1) return false;
  return safeEqualText(hash, ticketHash(userId, taskId, hour));
}

/** True when the server can ask Printful for photos: it has a key, and a public address Printful can fetch files from. */
export function photoMockupsReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.PRINTFUL_API_KEY?.trim()) && isPublicHttpUrl(env.APP_PUBLIC_URL?.trim() ?? "");
}

function providerFor(deps: Deps): PrintfulProvider {
  if (deps.provider) return deps.provider;
  const apiKey = process.env.PRINTFUL_API_KEY?.trim();
  if (!apiKey) throw new PublicError("Real photos switch on once the shop's Printful key is set.");
  return createPrintfulProvider({
    apiKey,
    storeId: process.env.PRINTFUL_STORE_ID?.trim() || undefined,
    // The visitor is waiting. Anything slower comes back as pending and the studio asks again.
    mockupPoll: { attempts: 6, delayMs: 1500 },
    // House pieces read their print areas from the synced catalog, not page after page of Printful.
    pieces: syncedPieces,
  });
}

/** Reads the spots a maker sent: each a spot this piece prints, once, with a print file this maker owns. */
async function readSpots(
  userId: string,
  input: unknown,
  allowed: readonly string[],
): Promise<{ placement: string; fileId: string }[]> {
  if (!Array.isArray(input) || input.length === 0) throw new PublicError("Put art on a spot first.");
  const seen = new Set<string>();
  const spots: { placement: string; fileId: string }[] = [];
  for (const entry of input.slice(0, 8)) {
    const record = (entry ?? {}) as Record<string, unknown>;
    const placement = String(record.placement ?? "");
    const fileId = String(record.printFileId ?? "");
    if (!allowed.includes(placement)) throw new PublicError("That spot is not on this piece.");
    if (!fileId) throw new PublicError("A spot is missing its print file.");
    if (seen.has(placement)) continue;
    seen.add(placement);
    spots.push({ placement, fileId });
  }
  const sql = await getSql();
  for (const spot of spots) {
    const owned = await sql<{ id: string }>`
      select id from print_files where id = ${spot.fileId} and user_id = ${userId} limit 1
    `;
    if (!owned[0]) throw new PublicError("That print file is not yours.");
  }
  return spots;
}

/** The Printful product behind a piece: a house blank, or a piece the catalog sync found printable. */
async function photoTarget(
  productId: string,
): Promise<{ printfulId: string | number; technique: string; placements: { placement: string; technique?: string }[] } | null> {
  const house = houseBlank(productId) ?? houseBlankByPrintfulId(productId);
  if (house) return house;
  const { catalogPiece } = await import("../pod/catalog.server.ts");
  const piece = await catalogPiece(productId);
  return piece ? { printfulId: piece.summary.id, technique: "dtg", placements: piece.summary.spots } : null;
}

/** Said when a photo set would be printed and stitched before Printful has proven it takes one. */
function notBoth(): PublicError {
  return new PublicError(
    readPodMode(process.env) === "live"
      ? "Printful makes a piece stitched or printed, not both. Clear one."
      : "Real photos of a printed and stitched piece aren't ready yet.",
  );
}

export async function makePhotoMockup(
  userId: string,
  input: { productId: string; variantId: string; spots: unknown },
  deps: Deps = {},
): Promise<PhotoResult> {
  if (!deps.provider && !photoMockupsReady()) {
    throw new PublicError("Real photos switch on once the shop's Printful key and public address are set.");
  }
  const blank = await photoTarget(input.productId);
  if (!blank) throw new PublicError("Real photos are for pieces the shop can print.");
  const variantId = /^\d+$/.test(input.variantId)
    ? input.variantId
    : printfulVariantFor(input.variantId);
  if (!variantId) throw new PublicError("Pick a colour and size first.");
  const provider = providerFor(deps);
  const spots = await readSpots(
    userId,
    input.spots,
    blank.placements.map((spot) => spot.placement),
  );
  // A stitched spot is embroidered, the rest printed the blank's way. Both in one task only once
  // mixing is on, and only for a product that carries the mix charge (checked once it is read).
  const kind = (spot: { placement: string }) => (isStitched(spot) ? STITCHED : blank.technique);
  const techniques = new Set(spots.map(kind));
  const mixed = techniques.size > 1;
  if (mixed && !(deps.mixed ?? MIXED_LIVE)) throw notBoth();
  const urls = spots.map((spot) => ({ ...spot, url: fileUrl(spot.fileId) }));
  if (urls.some((spot) => !isPublicHttpUrl(spot.url))) {
    throw new Error("Printful has to download the print file. Set APP_PUBLIC_URL to the public https origin.");
  }
  // Printful's own product: its print areas, and the neck labels it really offers.
  const readProduct = async (): Promise<CatalogProduct> => {
    try {
      return await provider.getProduct(String(blank.printfulId));
    } catch (error) {
      console.error("photo mockup: product", {
        printfulId: String(blank.printfulId),
        message: (error instanceof Error ? error.message : String(error)).slice(0, 200),
      });
      throw new PublicError(FALLBACK.photos, 503);
    }
  };
  // A printed and stitched piece (only once mixing is on) reads the product first, so one
  // refused for want of the mix charge uses no allowance.
  const early = mixed ? await readProduct() : null;
  if (early && early.mixedExtraWholesaleCents == null) throw notBoth();
  // Counted only now, so a request that fails its own checks uses nothing.
  await assertPhotoAllowed(userId, deps.at);
  const product = early ?? (await readProduct());
  // A label or a stitched spot is asked for only once Printful's product has offered it (printful.ts checks).
  const offered = new Set(product.placements.map((spot) => spot.placement));
  const gated = blank.placements.filter((spot) => /^label_/.test(spot.placement) || isStitched(spot));
  if (spots.some((spot) => gated.some((item) => item.placement === spot.placement) && !offered.has(spot.placement))) {
    throw new PublicError("That spot is not on this piece.");
  }
  // Printful's own print areas, so the art lands where the print file puts it. With no area
  // Printful would guess where the art goes, so nothing is sent.
  const areas: PrintArea[] = product.variants.find((item) => item.id === variantId)?.printAreas ?? [];
  const missing = spots.find((spot) => !areas.some((area) => area.placement === spot.placement));
  if (missing) {
    console.error("photo mockup: no print area", { printfulId: String(blank.printfulId), placement: missing.placement });
    throw new PublicError(FALLBACK.photos, 503);
  }
  const set = await provider.createPhotoSet({
    productId: String(blank.printfulId),
    variantId,
    technique: mixed ? blank.technique : ([...techniques][0] ?? blank.technique),
    spots: urls.map((spot) => ({
      placement: spot.placement,
      url: spot.url,
      area: areas.find((area) => area.placement === spot.placement),
      ...(mixed ? { technique: kind(spot) } : {}),
    })),
  });
  // Printful's own reason stays in the log; the designer reads a plain sentence.
  if (set.status === "failed") throw new Error(set.error || "Printful could not make the photos.");
  return { taskId: set.taskId, ticket: photoTicket(userId, set.taskId, deps.at), status: set.status, photos: set.photos };
}

/** Asks Printful again about a task that was still rendering. Only the person who asked can. */
export async function checkPhotoMockup(
  userId: string,
  input: { taskId: string; ticket?: string },
  deps: Deps = {},
): Promise<PhotoResult> {
  const id = String(input.taskId ?? "").trim();
  const ticket = String(input.ticket ?? "");
  // A job that isn't theirs reads the same as one that never was.
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !ticketHolds(ticket, userId, id, deps.at ?? new Date())) {
    throw new PublicError(FALLBACK.photos, 404);
  }
  const provider = providerFor(deps);
  await assertPhotoPollAllowed(userId, deps.at);
  const set = await provider.getPhotoSet(id);
  if (set.status === "failed") throw new Error(set.error || "Printful could not make the photos.");
  return { taskId: id, ticket, status: set.status, photos: set.photos };
}
