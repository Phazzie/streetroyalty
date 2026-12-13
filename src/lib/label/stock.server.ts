import { getSql } from "../db.ts";
import { garmentMockupSvg } from "../gfx/garments/index.ts";
import { blankDrawShape, houseAreas, houseBlank } from "../pod/house-blanks.ts";
import type { CatalogProduct, CatalogVariant } from "../pod/types.ts";
import {
  generateMockup,
  openCatalog,
  publishDesign,
  saveDesign,
  storePrintFile,
  unpublishDesign,
} from "../studio/designs.server.ts";
import { keepMockup } from "../studio/keep-mockup.server.ts";
import { parseMockupUrl } from "../studio/validate.ts";
import {
  ALL_LAUNCH_PIECES,
  LABEL_MAKER,
  LABEL_ON_RACK,
  LAUNCH_PIECES,
  launchLayers,
  MAKERS,
  onRack,
  pieceMaker,
  printName,
  type LaunchPiece,
  type MakerKey,
} from "./launch.ts";

/** The print files, as data URLs, loaded only when a piece is being made. */
const PRINTS = import.meta.glob<string>("./prints/*.png", { query: "?inline", import: "default" });

export async function launchPrint(piece: LaunchPiece, placement: string): Promise<string> {
  const load = PRINTS[`./prints/${printName(piece, placement)}`];
  if (!load) throw new Error(`No print file for ${piece.key} ${placement}.`);
  return load();
}

function pickVariant(product: CatalogProduct, piece: LaunchPiece): CatalogVariant {
  const blank = houseBlank(piece.blank);
  const colorName = blank?.colors.find((color) => color.code === piece.color)?.name ?? "";
  const ofColor = product.variants.filter(
    (variant) =>
      variant.retailCents != null &&
      (variant.colorCode === piece.color ||
        variant.color.toLowerCase() === colorName.toLowerCase()),
  );
  const variant =
    ofColor.find((item) => item.size === "M") ??
    ofColor.find((item) => item.size === "One size") ??
    ofColor[0];
  if (!variant) throw new Error(`${product.name} has no ${colorName || piece.color}.`);
  return variant;
}

async function ensureMaker(key: MakerKey) {
  const maker = MAKERS[key];
  const email = `${maker.handle}@streetroyalty.invalid`;
  const sql = await getSql();
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified")
    values (${maker.id}, ${maker.name}, ${key === "label" ? "label@streetroyalty.invalid" : email}, true)
    on conflict do nothing
  `;
  await sql`
    insert into profiles (user_id, handle, display_name, bio)
    values (${maker.id}, ${maker.handle}, ${maker.name}, ${maker.bio})
    on conflict do nothing
  `;
  // The handle has to be the label's own. If someone else holds it, stock nothing under it.
  const owner = await sql<{
    user_id: string;
  }>`select user_id from profiles where handle = ${maker.handle}`;
  if (owner[0]?.user_id !== maker.id)
    throw new Error(`The handle ${maker.handle} belongs to someone else.`);
}

/** Makes and publishes one launch piece, through the same save and publish a maker uses. */
export async function makeLaunchPiece(piece: LaunchPiece): Promise<string> {
  const maker = pieceMaker(piece);
  const blank = houseBlank(piece.blank);
  if (!blank) throw new Error(`No house blank ${piece.blank}.`);
  const [main, ...rest] = piece.spots;
  if (!main) throw new Error(`${piece.key} has no spots.`);
  const { product } = await openCatalog(blank.id);
  const variant = pickVariant(product, piece);
  const layers = launchLayers(main);
  const printFile = await launchPrint(piece, main.placement);
  const spots = [];
  for (const spot of rest) {
    spots.push({
      placement: spot.placement,
      layers: launchLayers(spot),
      printFileId: await storePrintFile(maker.id, await launchPrint(piece, spot.placement)),
    });
  }
  const area = houseAreas(blank).find((item) => item.placement === main.placement);
  let mockupUrl: string;
  try {
    ({ mockupUrl } = await generateMockup({
      productId: blank.id,
      variantId: variant.id,
      placement: main.placement,
      layers,
      printFile,
      userId: maker.id,
    }));
    // Printful's link dies after a day, so the copy is kept here, where a failed one can fall back.
    const picture = parseMockupUrl(mockupUrl);
    if (picture?.kind === "printful") mockupUrl = await keepMockup(picture.url);
  } catch {
    // Printful's photo is still rendering, can't be fetched or can't be copied. The flat drawing is honest too.
    mockupUrl = garmentMockupSvg({
      shape: blankDrawShape(blank),
      colorHex: variant.colorHex,
      placement: main.placement,
      layers,
      printArea: area,
    });
  }
  const saved = await saveDesign(maker.id, {
    title: piece.title,
    productId: blank.id,
    variantId: variant.id,
    placement: main.placement,
    layers,
    printFile,
    mockupUrl,
    spots,
  });
  try {
    await publishDesign(maker.id, saved.id);
  } catch (error) {
    const sql = await getSql();
    await sql`delete from designs where id = ${saved.id} and user_id = ${maker.id}`;
    throw error;
  }
  return saved.id;
}

/**
 * Puts every launch piece on the rack that isn't there yet. Each piece is claimed
 * first, so two servers never make it twice. A piece that fails gives its claim
 * back and is tried again the next time a server starts.
 */
export async function stockLabel(
  pieces: readonly LaunchPiece[] = ALL_LAUNCH_PIECES.filter((piece) => onRack(piece)),
): Promise<{ made: string[]; failed: string[] }> {
  const sql = await getSql();
  // A claim with no design after 30 minutes is from a server that stopped mid-piece. Free it.
  // If that server was only slow, it checks its claim before keeping what it made (below).
  await sql`
    delete from label_stock
    where design_id is null and created_at < now() - interval '30 minutes'
  `;
  const done = await sql<{ piece_key: string }>`select piece_key from label_stock`;
  const have = new Set(done.map((row) => row.piece_key));
  const todo = pieces.filter((piece) => !have.has(piece.key));
  const made: string[] = [];
  const failed: string[] = [];
  if (todo.length === 0) return { made, failed };
  const blocked = new Set<MakerKey>();
  for (const key of new Set(todo.map((piece) => piece.maker ?? "label"))) {
    try {
      await ensureMaker(key);
    } catch (error) {
      blocked.add(key);
      console.warn(`[label] ${key} shop not stocked:`, error);
    }
  }
  for (const piece of todo) {
    if (blocked.has(piece.maker ?? "label")) {
      failed.push(piece.key);
      continue;
    }
    const claimed = await sql<{ piece_key: string }>`
      insert into label_stock (piece_key) values (${piece.key})
      on conflict do nothing
      returning piece_key
    `;
    if (!claimed[0]) continue;
    try {
      // An earlier run may have published this piece and stopped before recording it.
      // Keep that one instead of publishing a second copy.
      const earlier = await sql<{ id: string }>`
        select id from designs
        where user_id = ${pieceMaker(piece).id} and title = ${piece.title} and status = 'published'
        order by created_at limit 1
      `;
      const id = earlier[0]?.id ?? (await makeLaunchPiece(piece));
      const kept = await sql<{ piece_key: string }>`
        update label_stock set design_id = ${id}
        where piece_key = ${piece.key} and design_id is null
        returning piece_key
      `;
      if (!kept[0]) {
        // Our claim went stale and another server made this piece. Take ours back off the rack.
        // Only a copy nobody recorded: another run may have adopted this very design.
        if (!earlier[0])
          await sql`
            delete from designs
            where id = ${id} and user_id = ${pieceMaker(piece).id}
              and not exists (select 1 from label_stock where design_id = ${id})
          `;
        continue;
      }
      made.push(piece.key);
    } catch (error) {
      await sql`delete from label_stock where piece_key = ${piece.key} and design_id is null`;
      failed.push(piece.key);
      console.warn(`[label] ${piece.key} did not go on the rack:`, error);
    }
  }
  return { made, failed };
}

/**
 * A report the shop took the piece down for, or is still judging. False when it can't tell.
 * Mirrors the report check inside `publishDesign` (designs.server.ts); change both together.
 */
async function underReport(designId: string): Promise<boolean> {
  try {
    const sql = await getSql();
    const rows = await sql`
      select 1 from reports
      where kind = 'piece' and target_id = ${designId} and status in ('removed', 'open')
      limit 1
    `;
    return rows.length > 0;
  } catch {
    return false;
  }
}

export type RackSettled = { hidden: string[]; shown: string[]; held: string[]; failed: string[] };

/**
 * Puts the label's own pieces on or off the rack, as `LABEL_ON_RACK` says, through the
 * same take-down and publish a designer uses. Nothing is deleted. Off takes down every
 * published piece the label owns. On puts back the drafts `label_stock` recorded; a piece
 * the shop took down after a report, or is judging, stays down and is `held`. Throws only
 * when the first read fails.
 */
export async function settleLabelRack(labelOnRack = LABEL_ON_RACK): Promise<RackSettled> {
  const sql = await getSql();
  const settled: RackSettled = { hidden: [], shown: [], held: [], failed: [] };
  if (!labelOnRack) {
    const live = await sql<{ id: string }>`
      select id from designs where user_id = ${LABEL_MAKER.id} and status = 'published' order by id
    `;
    for (const { id } of live) {
      try {
        await unpublishDesign(LABEL_MAKER.id, id);
        settled.hidden.push(id);
      } catch (error) {
        settled.failed.push(id);
        console.warn("[label] could not take this piece off the rack:", id, error);
      }
    }
    if (settled.hidden.length > 0) console.info("[label] off the rack:", settled.hidden.length);
    return settled;
  }
  const keys = LAUNCH_PIECES.map((piece) => piece.key).join(",");
  const drafts = await sql<{ id: string }>`
    select d.id from label_stock k
    join designs d on d.id = k.design_id
    where d.user_id = ${LABEL_MAKER.id} and d.status = 'draft'
      and k.piece_key = any(string_to_array(${keys}, ','))
    order by d.id
  `;
  for (const { id } of drafts) {
    try {
      await publishDesign(LABEL_MAKER.id, id);
      settled.shown.push(id);
    } catch (error) {
      // publishDesign refuses a piece under a report; that is the shop's call, not a failure.
      if (await underReport(id)) settled.held.push(id);
      else settled.failed.push(id);
      console.warn("[label] could not put this piece back on the rack:", id, error);
    }
  }
  if (settled.shown.length > 0) console.info("[label] back on the rack:", settled.shown.length);
  return settled;
}

let stocking: Promise<unknown> | null = null;
let retryAfter = 0;
/** A piece that failed is tried again after this long, not on every page view. */
const RETRY_MS = 5 * 60 * 1000;
/** A page waits at most this long for stocking, then shows what is already there. */
const WAIT_MS = 8000;

/**
 * Once per server: put the label's pieces where the switch says, then stock the rack, and
 * never let a failure here break the page asking. `labelOnRack` is for tests and only
 * counts on a fresh run (after `resetLabelStockForTests()`): the once-per-server promise
 * ignores it afterwards.
 */
export function ensureLabelStock(labelOnRack = LABEL_ON_RACK): Promise<unknown> {
  // Tests empty the tables before each one and count what they put there themselves.
  if (process.env.VITEST && process.env.SR_LABEL_STOCK !== "1") return Promise.resolve();
  if (stocking && retryAfter && Date.now() > retryAfter) stocking = null;
  if (!stocking) {
    retryAfter = 0;
    const later = () => {
      retryAfter = Date.now() + RETRY_MS;
    };
    stocking = settleLabelRack(labelOnRack)
      .then(
        // A held piece stays down until the shop says otherwise: no point trying again.
        (settled) => {
          if (settled.failed.length > 0) later();
        },
        (error) => {
          later();
          console.warn("[label] settling the rack failed:", error);
        },
      )
      .then(() => stockLabel(ALL_LAUNCH_PIECES.filter((piece) => onRack(piece, labelOnRack))))
      .then(
        (result) => {
          if (result.failed.length > 0) later();
        },
        (error) => {
          later();
          console.warn("[label] stocking the rack failed:", error);
        },
      );
  }
  const run = stocking;
  // Stocking keeps going in the background; the page only waits a short while for it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise((resolve) => {
    timer = setTimeout(resolve, WAIT_MS);
  });
  return Promise.race([run, wait]).finally(() => clearTimeout(timer));
}

export function resetLabelStockForTests() {
  stocking = null;
  retryAfter = 0;
}
