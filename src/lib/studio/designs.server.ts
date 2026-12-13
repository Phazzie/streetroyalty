import { getSql } from "../db.ts";
import { isStitched, STITCH_FEE_CENTS_PER_SPOT, stitchesIn, stitchFeeCents, stitchFeeRefusal } from "../pod/embroidery.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import { centsToDecimal } from "../pod/money.ts";
import type { CatalogProduct } from "../pod/types.ts";
import {
  imageDimensions,
  isPublicHttpUrl,
  parseLayers,
  parsePrintFile,
  printQualityWarning,
  slugify,
} from "./validate.ts";
import type { CollectionRecord, DesignRecord, DesignSummary, ShopPiece } from "./models.ts";
import { spotClashes } from "./print-spots.ts";
import {
  activePrinter,
  catalogIdFor,
  catalogLookupId,
  findVariant,
  resolveTemplateId,
  type PrinterId,
} from "./garment-bridge.ts";
import {
  designSpots,
  fileUrl,
  keptDesignSpots,
  ownedDesign,
  readStudioConfig,
  record,
  spotExtraCents,
  summary,
  type DesignRow,
} from "./shared.server.ts";
import type { DesignSpot } from "./models.ts";
import { shownLayers } from "./layers.ts";
import { visualLayers } from "./design-key.ts";
import { cleanTags, DESCRIPTION_MAX } from "./look-over.ts";
import { pricePiece } from "../stores/price.server.ts";
import { fallbackPrintArea } from "./blanks.ts";
import { readStoreSettings } from "../stores/settings.ts";
import { brandForMaker } from "../brand/brand.server.ts";
import { savedPicture } from "./keep-mockup.server.ts";
import {
  assertMayOpenStore,
  ensureStore,
  storeIdFor,
  storeKindFor,
} from "../stores/stores.server.ts";
import { PublicError } from "../errors.ts";
import { DATA_MARKER, pictureAddress } from "../social/picture.ts";

function printerNow(): PrinterId {
  return activePrinter(readPodMode(process.env));
}

/** Load the printer's product for a template id or an unmapped catalog id. */
export async function openCatalog(productId: string) {
  const printer = printerNow();
  const templateId = resolveTemplateId(productId, printer);
  const catalogId = templateId ? catalogIdFor(printer, templateId) : productId;
  if (!catalogId) throw new Error("That garment is not bound to this printer yet.");
  const provider = getPodProvider();
  const product = await provider.getProduct(catalogId);
  // A Printful id served as its house piece (practice mode, no synced row) saves the house id.
  const served = templateId ?? resolveTemplateId(product.id, printer);
  return { provider, printer, templateId: served ?? productId, catalogId, product };
}

export async function listCollections(userId: string): Promise<CollectionRecord[]> {
  const sql = await getSql();
  const rows = await sql<{ id: string; name: string; count: number }>`
    select c.id, c.name, count(d.id)::int as count
    from collections c
    left join designs d on d.collection_id = c.id
    where c.user_id = ${userId}
    group by c.id, c.name
    order by c.created_at asc
  `;
  return rows.map((row) => ({ id: row.id, name: row.name, count: Number(row.count) }));
}

export async function createCollection(userId: string, name: string): Promise<CollectionRecord> {
  const trimmed = name.trim().slice(0, 60);
  if (trimmed.length < 2) throw new Error("Name the collection.");
  const sql = await getSql();
  const id = crypto.randomUUID();
  await sql`insert into collections (id, user_id, name) values (${id}, ${userId}, ${trimmed})`;
  return { id, name: trimmed, count: 0 };
}

/**
 * A list's summary, with its picture as a link. The list selects only what summary() reads,
 * and the data-URL marker in place of the picture, so no picture leaves the database here.
 */
function listed(row: DesignRow): DesignSummary {
  return { ...summary(row), mockupUrl: pictureAddress(row.id, row.mockup_url, row.updated_at) };
}

export async function listDesigns(userId: string): Promise<DesignSummary[]> {
  const sql = await getSql();
  const rows = await sql<DesignRow>`
    select d.id, d.user_id, d.collection_id, d.title, d.slug, d.status, d.product_id,
      d.product_name, d.product_type, d.variant_id, d.variant_label, d.color_name, d.color_hex,
      d.size_label, d.placement, d.technique, d.retail_cents, d.currency, d.template_id,
      d.provider, d.blurb, d.tags_json, d.updated_at,
      case when left(d.mockup_url, 5) = ${DATA_MARKER} then ${DATA_MARKER} else d.mockup_url end
        as mockup_url,
      c.name as collection_name
    from designs d
    left join collections c on c.id = d.collection_id
    where d.user_id = ${userId}
    order by d.updated_at desc
  `;
  return rows.map(listed);
}

export async function getDesign(userId: string, designId: string): Promise<DesignRecord> {
  const sql = await getSql();
  const row = await ownedDesign(sql, userId, designId);
  if (!row) throw new Error("That design is not on your rack.");
  return record(row);
}

type SaveInput = {
  id?: string;
  title: string;
  collectionId?: string | null;
  productId: string;
  variantId: string;
  placement: string;
  layers: unknown;
  printFile?: unknown;
  mockupUrl?: string | null;
  /**
   * The other spots with art, besides `placement`. Each one names a print file
   * already uploaded with `storePrintFile`, so one save never carries more
   * than one picture.
   */
  spots?: unknown;
  /** The listing's description and tags. Left out, a saved piece keeps the ones it had. */
  blurb?: unknown;
  tags?: unknown;
};

/** Stores one print file for a spot and returns its id. */
export async function storePrintFile(userId: string, printFile: unknown): Promise<string> {
  const print = parsePrintFile(printFile);
  if (!print) throw new Error("There is no print file to keep.");
  const id = crypto.randomUUID();
  const sql = await getSql();
  await sql`insert into print_files (id, user_id, mime, data_base64) values (${id}, ${userId}, ${print.mime}, ${print.base64})`;
  return id;
}

/** Reads the extra spots a maker sent, keeping only spots this product prints and files this maker owns. */
async function parseExtraSpots(
  userId: string,
  input: unknown,
  product: CatalogProduct,
  primary: string,
): Promise<DesignSpot[]> {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new Error("The spots did not come through.");
  const seen = new Set([primary]);
  const spots: DesignSpot[] = [];
  const sql = await getSql();
  for (const entry of input.slice(0, product.placements.length)) {
    const item = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const key = String(item.placement ?? "");
    const placement = product.placements.find((option) => option.placement === key);
    if (!placement) throw new Error("That product does not print there.");
    if (seen.has(key)) continue;
    seen.add(key);
    // A spot with no art is not kept. One with only hidden art is kept, with no print file.
    if (!Array.isArray(item.layers) || item.layers.length === 0) continue;
    const layers = parseLayers(item.layers);
    let printFileId: string | null = null;
    if (item.printFileId && shownLayers(layers).length > 0) {
      const id = String(item.printFileId);
      const owned = await sql<{ id: string }>`
        select id from print_files where id = ${id} and user_id = ${userId} and mime like 'image/%'
      `;
      if (!owned[0]) throw new Error("A print file for one of the spots is missing.");
      printFileId = id;
    }
    spots.push({ placement: key, technique: placement.technique, layers, printFileId });
  }
  return spots;
}

export async function saveDesign(
  userId: string,
  input: SaveInput,
): Promise<DesignRecord & { warnings: string[] }> {
  const title = input.title.trim().slice(0, 80);
  if (title.length < 2) throw new Error("Name the piece.");
  const layers = parseLayers(input.layers);
  // The row's own spot is the one that always prints, so a save with nothing shown there is refused.
  if (shownLayers(layers).length === 0) throw new Error("Show at least one layer. Nothing on the main spot would print.");
  const print = parsePrintFile(input.printFile);
  const { printer, templateId, catalogId, product } = await openCatalog(input.productId);
  const variant = product.variants.find((item) => item.id === input.variantId);
  if (!variant || variant.retailCents == null)
    throw new Error("That size and color is not in the catalog.");
  const placement = product.placements.find((item) => item.placement === input.placement);
  if (!placement) throw new Error("That product does not print there.");
  const extraSpots = await parseExtraSpots(userId, input.spots, product, placement.placement);
  // A spot whose layers are all hidden doesn't print, so it can't clash or need a print area.
  const printingSpots = extraSpots.filter((spot) => shownLayers(spot).length > 0);
  const [clash] = spotClashes(product, [placement.placement, ...printingSpots.map((spot) => spot.placement)]);
  if (clash) {
    const [earlier, later] = clash.map((key) => product.placements.find((item) => item.placement === key)?.title ?? key);
    throw new Error(`Printful prints the ${earlier} or the ${later}, not both. Clear one.`);
  }
  // Every printed spot needs its own print area on this size and colour, or its file would be cut to another spot's.
  const unsized = [placement, ...printingSpots].find((spot) => !variant.printAreas.some((area) => area.placement === spot.placement));
  if (unsized) {
    const name = product.placements.find((item) => item.placement === unsized.placement)?.title ?? unsized.placement;
    throw new Error(`Printful can't print the ${name} on that size and colour. Pick another, or clear the ${name}.`);
  }
  const sql = await getSql();
  if (input.collectionId) {
    const owned = await sql<{
      id: string;
    }>`select id from collections where id = ${input.collectionId} and user_id = ${userId}`;
    if (!owned[0]) throw new Error("That collection is not yours.");
  }
  const id = input.id || crypto.randomUUID();
  const existing = input.id ? await ownedDesign(sql, userId, input.id) : null;
  if (input.id && !existing) throw new Error("That design is not on your rack.");
  // A stitched spot whose art is unchanged keeps the file it had, so its stitch file and the
  // fee agreed for it carry over. The studio sends fresh files with every save.
  const keptFile = stitchedFileKeeper(existing, templateId);
  for (const spot of extraSpots) if (spot.printFileId) spot.printFileId = keptFile(spot) ?? spot.printFileId;
  const keptMain = keptFile({ placement: placement.placement, technique: placement.technique, layers });
  const newMain = !keptMain && print ? crypto.randomUUID() : null;
  const printFileId = keptMain ?? newMain ?? existing?.print_file_id ?? null;
  // The stitched files this save leaves printing, each on its spot.
  const stitchedNow = [
    ...(isStitched(placement) && printFileId ? [{ placement: placement.placement, file: printFileId }] : []),
    ...printingSpots.flatMap((spot) => (isStitched(spot) && spot.printFileId ? [{ placement: spot.placement, file: spot.printFileId }] : [])),
  ];
  // A piece already on the rack can't take a stitched file by a later save that wasn't agreed
  // at publish, where the stitch file fee is shown. A hidden spot doesn't print. Refused
  // before anything is written.
  if (existing?.status === "published" && storeKindFor(userId) !== "house") {
    const stitchedSpots = [...(isStitched(placement) ? [placement] : []), ...printingSpots.filter(isStitched)];
    const agreed = await agreedFiles(existing.id);
    if (stitchedSpots.length > stitchedNow.length || stitchedNow.some((spot) => !agreed.has(spot.file)))
      throw new PublicError("This piece is on the rack. New stitched art needs a new stitch file, so remix it and stitch the copy.");
  }
  // A Printful photo's link dies after a day, so the site keeps its own copy, before anything is written.
  const { mockup, warning: pictureWarning } = await savedPicture(input.mockupUrl, existing?.mockup_url);
  if (newMain && print) {
    await sql`insert into print_files (id, user_id, mime, data_base64) values (${newMain}, ${userId}, ${print.mime}, ${print.base64})`;
  }
  const warnings: string[] = pictureWarning ? [pictureWarning] : [];
  if (print) {
    const dims = imageDimensions(print.mime, print.base64);
    const area = fallbackPrintArea(variant.printAreas, placement.placement);
    if (dims && area) {
      const warning = printQualityWarning(dims, area);
      if (warning) warnings.push(warning);
    }
  }
  const layersJson = JSON.stringify(layers);
  const blurb =
    input.blurb === undefined
      ? (existing?.blurb ?? "")
      : String(input.blurb ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, DESCRIPTION_MAX);
  const tagsJson = input.tags === undefined ? (existing?.tags_json ?? "[]") : JSON.stringify(cleanTags(input.tags));
  const spotsJson =
    extraSpots.length > 0
      ? JSON.stringify([
          { placement: placement.placement, technique: placement.technique, layers, printFileId },
          ...extraSpots,
        ])
      : null;
  // Printful charges for each extra spot it prints. The price carries it, and so does the
  // designer's own price change, which a save keeps.
  const priced = pricePiece(
    {
      ...(existing ?? ({} as DesignRow)),
      product_id: templateId,
      template_id: templateId,
      placement: placement.placement,
      technique: placement.technique,
      layers_json: JSON.stringify(layers),
      spots_json:
        extraSpots.length > 0
          ? JSON.stringify([{ placement: placement.placement, layers }, ...extraSpots])
          : null,
      print_file_id: printFileId,
      price_delta_cents: existing?.price_delta_cents ?? 0,
    },
    product,
    variant,
  );
  const retailCents =
    priced?.unitCents ??
    variant.retailCents +
      spotExtraCents(product, [placement.placement, ...printingSpots.map((spot) => spot.placement)]);
  const storeId = storeIdFor(userId);
  if (existing) {
    await sql`
      update designs set
        title = ${title},
        collection_id = ${input.collectionId || null},
        product_id = ${templateId},
        template_id = ${templateId},
        provider = ${printer},
        provider_catalog_id = ${catalogId},
        provider_variant_id = ${variant.id},
        product_name = ${product.name},
        product_type = ${product.type},
        variant_id = ${variant.id},
        variant_label = ${variant.name},
        color_name = ${variant.color},
        color_hex = ${variant.colorHex},
        size_label = ${variant.size},
        placement = ${placement.placement},
        technique = ${placement.technique},
        layers_json = ${layersJson},
        spots_json = ${spotsJson},
        print_file_id = ${printFileId},
        mockup_url = ${mockup},
        retail_cents = ${retailCents},
        blurb = ${blurb},
        tags_json = ${tagsJson},
        store_id = ${storeId},
        updated_at = now()
      where id = ${existing.id} and user_id = ${userId}
    `;
    // A stitched file this save took off the piece (spot cleared, hidden or moved, or new art)
    // is never ordered again, so its fee stops counting sales from now.
    const still = stitchedNow.map((spot) => `${spot.placement}|${spot.file}`).join(",");
    await sql`
      update stitch_fees set ended_at = now()
      where design_id = ${existing.id} and ended_at is null
        and not (placement || '|' || print_file_id = any(string_to_array(${still}, ',')))
    `;
    const saved = await ownedDesign(sql, userId, existing.id);
    if (!saved) throw new Error("Save did not land.");
    return { ...record(saved), warnings };
  }
  const slug = slugify(title, id);
  await sql`
    insert into designs (
      id, user_id, collection_id, title, slug, status, product_id, template_id, provider,
      provider_catalog_id, provider_variant_id, product_name, product_type,
      variant_id, variant_label, color_name, color_hex, size_label, placement, technique,
      layers_json, spots_json, print_file_id, mockup_url, retail_cents, currency,
      blurb, tags_json, store_id
    ) values (
      ${id}, ${userId}, ${input.collectionId || null}, ${title}, ${slug}, 'draft', ${templateId}, ${templateId}, ${printer},
      ${catalogId}, ${variant.id}, ${product.name}, ${product.type},
      ${variant.id}, ${variant.name}, ${variant.color}, ${variant.colorHex}, ${variant.size}, ${placement.placement}, ${placement.technique},
      ${layersJson}, ${spotsJson}, ${printFileId}, ${mockup}, ${retailCents}, 'USD',
      ${blurb}, ${tagsJson}, ${storeId}
    )
  `;
  const saved = await ownedDesign(sql, userId, id);
  if (!saved) throw new Error("Save did not land.");
  return { ...record(saved), warnings };
}

/**
 * Finds the file a stitched spot already has when its art is unchanged: same blank, same
 * spot, same layers. Null for a printed spot, new art, or a piece saved for the first time.
 */
function stitchedFileKeeper(existing: DesignRow | null, templateId: string) {
  const before =
    existing && (existing.template_id ?? existing.product_id) === templateId ? keptDesignSpots(existing) : [];
  return (spot: Pick<DesignSpot, "placement" | "technique" | "layers">): string | null => {
    if (!isStitched(spot)) return null;
    // A lock changes no stitches, so locking a layer keeps the agreed file.
    const layers = JSON.stringify(visualLayers(spot.layers));
    const same = before.find(
      (old) =>
        old.placement === spot.placement &&
        isStitched(old) &&
        old.printFileId &&
        JSON.stringify(visualLayers(old.layers)) === layers,
    );
    return same?.printFileId ?? null;
  };
}

/** The stitched files still on a piece whose fee its maker agreed to. */
async function agreedFiles(designId: string): Promise<Set<string>> {
  const sql = await getSql();
  const rows = await sql<{ print_file_id: string }>`
    select print_file_id from stitch_fees where design_id = ${designId} and ended_at is null
  `;
  return new Set(rows.map((row) => row.print_file_id));
}

export async function generateMockup(input: {
  productId: string;
  variantId: string;
  placement: string;
  layers: unknown;
  printFile?: unknown;
  userId?: string;
}): Promise<{ mockupUrl: string; status: string }> {
  const layers = parseLayers(input.layers);
  const { provider, product } = await openCatalog(input.productId);
  const variant = product.variants.find((item) => item.id === input.variantId);
  if (!variant) throw new Error("Pick a color and size first.");
  const placement = product.placements.find((item) => item.placement === input.placement);
  if (!placement) throw new Error("That placement is not on this product.");
  const area = fallbackPrintArea(variant.printAreas, placement.placement);
  let publicUrl: string | undefined;
  if (readStudioConfig().podMode === "live") {
    const print = parsePrintFile(input.printFile);
    if (!print || !input.userId)
      throw new Error("Sign in and export the print file before asking Printful for a mockup.");
    const sql = await getSql();
    const fileId = crypto.randomUUID();
    await sql`insert into print_files (id, user_id, mime, data_base64) values (${fileId}, ${input.userId}, ${print.mime}, ${print.base64})`;
    publicUrl = fileUrl(fileId);
    if (!isPublicHttpUrl(publicUrl)) {
      throw new Error(
        "Printful has to download the print file. Set APP_PUBLIC_URL to the public https origin.",
      );
    }
    await provider.uploadFile({ url: publicUrl, filename: `${fileId}.png` });
  }
  const mockup = await provider.createMockup({
    productId: product.id,
    variantId: variant.id,
    placement: placement.placement,
    technique: placement.technique,
    fileUrl: publicUrl,
    colorHex: variant.colorHex,
    productType: product.type,
    layers,
    printArea: area,
  });
  if (mockup.status === "failed") throw new Error(mockup.error || "Mockup failed.");
  if (!mockup.mockupUrl) throw new Error("The mockup is still rendering. Try again in a moment.");
  return { mockupUrl: mockup.mockupUrl, status: mockup.status };
}

const NOT_YOURS = "That piece isn't one of yours.";
const UNDER_REPORT = "The shop is looking at a report on this piece. Try again once it's settled.";

/**
 * Puts a piece on the rack. A stitched piece in a designer's store needs its stitch file fee
 * agreed: `agreedCents` is the fee the studio showed, and must be today's quote unless
 * every stitched file was agreed before. House stores pay their own fees, so they skip it.
 */
export async function publishDesign(userId: string, designId: string, agreedCents?: number): Promise<DesignRecord> {
  const sql = await getSql();
  const row = await ownedDesign(sql, userId, designId);
  if (!row) throw new Error("That design is not on your rack.");
  if (!row.print_file_id) throw new Error("Save a print file before publishing.");
  const spots = designSpots(row);
  if (spots.some((spot) => !spot.printFileId))
    throw new Error("Save the piece again so every spot has its print file.");
  // Printful charges a one-time fee for each new stitched file; the designer agrees to it here.
  const stitched = spots.filter(isStitched);
  const agreed = stitched.length > 0 && storeKindFor(userId) !== "house" ? await agreedFiles(row.id) : null;
  const unagreed = agreed ? stitched.filter((spot) => !agreed.has(spot.printFileId ?? "")) : [];
  const quote = stitchFeeCents(stitched);
  if (unagreed.length > 0 && agreedCents !== quote) throw new PublicError(stitchFeeRefusal(unagreed.length));
  if (!row.mockup_url) throw new Error("Generate a mockup before publishing.");
  // The shop took this piece off the rack after a report. Only the shop can put it back.
  // While a report is still open, it waits for the shop's call.
  const held = await sql<{ status: string }>`
    select status from reports
    where kind = 'piece' and target_id = ${row.id} and status in ('removed', 'open')
    order by status = 'removed' desc
    limit 1
  `;
  if (held[0]?.status === "removed")
    throw new Error("The shop took this piece off the rack after a report. Ask the shop.");
  // A piece already live can still be saved and published again: only a piece coming back up waits.
  if (held[0] && row.status !== "published") throw new Error(UNDER_REPORT);
  // Publishing opens the maker's store the first time, if the shop lets new stores open.
  await assertMayOpenStore(userId);
  const store = await ensureStore(userId);
  const config = readStudioConfig();
  const templateId = row.template_id ?? row.product_id;
  const printer = printerNow();
  let providerProductId = row.provider_product_id ?? null;
  if (config.podMode === "live" && resolveTemplateId(templateId, printer) && !catalogIdFor(printer, templateId)) {
    throw new Error("That garment is not bound to this printer yet.");
  }
  // Printful's v1 store copy is unproven for stitched files and nothing reads it, so a
  // stitched piece skips it.
  if (config.podMode === "live" && stitched.length === 0) {
    const files = spots.map((spot) => ({
      placement: spot.placement,
      url: fileUrl(spot.printFileId ?? row.print_file_id ?? ""),
    }));
    if (files.some((file) => !isPublicHttpUrl(file.url)))
      throw new Error("Set APP_PUBLIC_URL so Printful can fetch the print file.");
    const synced = await getPodProvider().syncProduct({
      externalId: row.id,
      name: row.title,
      thumbnailUrl: row.mockup_url.startsWith("http") ? row.mockup_url : undefined,
      existingId: providerProductId ?? undefined,
      variants: [
        {
          catalogVariantId: row.provider_variant_id ?? row.variant_id,
          retailPrice: centsToDecimal(Number(row.retail_cents)),
          files,
        },
      ],
    });
    providerProductId = synced.id;
  }
  // Last, once nothing can refuse: one row for each stitched file newly agreed to.
  for (const spot of unagreed) {
    await sql`
      insert into stitch_fees (design_id, placement, print_file_id, maker_id, fee_cents)
      values (${row.id}, ${spot.placement}, ${spot.printFileId}, ${userId}, ${STITCH_FEE_CENTS_PER_SPOT})
      on conflict do nothing
    `;
  }
  await sql`
    update designs
    set status = 'published', provider_product_id = ${providerProductId}, store_id = ${store.id}, updated_at = now()
    where id = ${row.id} and user_id = ${userId}
  `;
  const saved = await ownedDesign(sql, userId, row.id);
  if (!saved) throw new Error("Publish did not land.");
  return record(saved);
}

/**
 * The designer takes their own piece off the rack: back to draft, as the shop's report
 * takedown does. Nothing is deleted and no Printful call is made, so publishing again
 * reuses the same product. Orders already placed still print. A second tap is safe. An open
 * report doesn't stop it: the row and picture stay for the shop to judge.
 */
export async function unpublishDesign(userId: string, designId: string): Promise<DesignRecord> {
  const sql = await getSql();
  await sql`
    update designs set status = 'draft', updated_at = now()
    where id = ${designId} and user_id = ${userId} and status = 'published'
  `;
  const row = await ownedDesign(sql, userId, designId);
  if (!row) throw new Error(NOT_YOURS);
  return record(row);
}

/**
 * Deletes the owner's draft, in one statement that refuses when anything still points at
 * it: an order (its split, or an older order's items), a remix, a battle vote, label stock
 * or an open report. A sale or remix that lands after deleteDraft's checks wins. Its print
 * files stay. True when the draft was deleted.
 */
export async function deleteDraftRow(userId: string, designId: string): Promise<boolean> {
  const sql = await getSql();
  const gone = await sql<{ id: string }>`
    delete from designs d
    where d.id = ${designId} and d.user_id = ${userId} and d.status = 'draft'
      and not exists (select 1 from sale_splits s where s.design_id = d.id)
      and not exists (
        select 1 from orders o
        where strpos(o.items_json, '"designId":"' || d.id || '"') > 0
          or strpos(o.items_json, '"designId": "' || d.id || '"') > 0
      )
      and not exists (select 1 from design_lineage l where l.parent_id = d.id or l.root_id = d.id)
      and not exists (select 1 from battle_votes b where b.winner_id = d.id or b.loser_id = d.id)
      and not exists (select 1 from label_stock k where k.design_id = d.id)
      and not exists (
        select 1 from reports r where r.kind = 'piece' and r.target_id = d.id and r.status = 'open'
      )
    returning d.id
  `;
  return gone.length > 0;
}

/** Why a draft can't be deleted, in the order the designer should hear it. Null when it can. */
async function deleteRefusal(userId: string, designId: string): Promise<string | null> {
  const sql = await getSql();
  const rows = await sql<{
    status: string;
    ordered: boolean;
    remixed: boolean;
    voted: boolean;
    label: boolean;
    reported: boolean;
  }>`
    select d.status,
      (exists (select 1 from sale_splits s where s.design_id = d.id)
        or exists (
          select 1 from orders o
          where strpos(o.items_json, '"designId":"' || d.id || '"') > 0
            or strpos(o.items_json, '"designId": "' || d.id || '"') > 0
        )) as ordered,
      exists (select 1 from design_lineage l where l.parent_id = d.id or l.root_id = d.id) as remixed,
      exists (select 1 from battle_votes b where b.winner_id = d.id or b.loser_id = d.id) as voted,
      exists (select 1 from label_stock k where k.design_id = d.id) as label,
      exists (
        select 1 from reports r where r.kind = 'piece' and r.target_id = d.id and r.status = 'open'
      ) as reported
    from designs d
    where d.id = ${designId} and d.user_id = ${userId}
  `;
  const row = rows[0];
  if (!row) return NOT_YOURS;
  if (row.status === "published") return "Take it off the rack first, then delete it.";
  if (row.ordered)
    return "Someone has ordered this piece, so it stays with your saved pieces. It's off the rack.";
  if (row.remixed)
    return "Other people remixed this piece, so it stays, to keep their credit. It's off the rack.";
  if (row.voted)
    return "People voted on this piece in a battle, so it stays with your saved pieces. It's off the rack.";
  if (row.label) return NOT_YOURS;
  if (row.reported) return UNDER_REPORT;
  return null;
}

/** Deletes a draft nobody ordered, remixed or voted on. Anything else stays as a private draft. */
export async function deleteDraft(userId: string, designId: string): Promise<{ deleted: true }> {
  const refusal = await deleteRefusal(userId, designId);
  if (refusal) throw new Error(refusal);
  if (await deleteDraftRow(userId, designId)) return { deleted: true };
  // Something landed between the checks and the delete. Say what, if it can be said.
  throw new Error(
    (await deleteRefusal(userId, designId)) ?? "That piece changed just now. Try again.",
  );
}

export async function listShop(): Promise<DesignSummary[]> {
  const sql = await getSql();
  const rows = await sql<DesignRow>`
    select id, user_id, collection_id, title, slug, status, product_id, product_name,
      product_type, variant_id, variant_label, color_name, color_hex, size_label, placement,
      technique, retail_cents, currency, template_id, provider, blurb, tags_json, updated_at,
      case when left(mockup_url, 5) = ${DATA_MARKER} then ${DATA_MARKER} else mockup_url end
        as mockup_url
    from designs where status = 'published' order by updated_at desc limit 60
  `;
  return rows.map(listed);
}

export async function getShopDesign(slug: string): Promise<ShopPiece> {
  const sql = await getSql();
  const rows =
    await sql<DesignRow>`select * from designs where slug = ${slug} and status = 'published'`;
  const row = rows[0];
  if (!row) throw new PublicError("That piece is not on the rack.", 404);
  const templateId = row.template_id ?? row.product_id;
  const lookup = catalogLookupId(printerNow(), templateId, row.provider_catalog_id);
  let product: CatalogProduct | null = null;
  // Set when Printful's product didn't load: the page offers the saved size and says the rest didn't load.
  let sizesMissing = false;
  if (lookup) {
    try {
      product = await getPodProvider().getProduct(lookup);
    } catch (error) {
      console.error("shop piece: product", {
        slug,
        message: (error instanceof Error ? error.message : String(error)).slice(0, 200),
      });
      sizesMissing = true;
    }
  }
  // A piece made while the shop ran in sandbox keeps its sandbox size id; live, it maps
  // to the same colour and size of the real Printful product, as the bag and checkout do.
  const chosen = product ? findVariant(product, printerNow(), row.variant_id) : undefined;
  const madeIn = chosen?.id ?? row.variant_id;
  // Each size costs what the cart will charge for it: every printed spot, and the designer's price.
  const priceOf = (variant: CatalogProduct["variants"][number]) =>
    product ? pricePiece(row, product, variant) : null;
  const spots = designSpots(row);
  const sizes = (product?.variants ?? [])
    .filter((variant) => {
      if (variant.retailCents == null) return false;
      // Printful can't make it right now, so it isn't offered. The cart refuses it too.
      if (!variant.inStock) return false;
      // Nor a size Printful doesn't stitch today, on a stitched piece.
      if (!stitchesIn(variant, spots)) return false;
      // A size Printful can stitch but not print keeps only stitched areas.
      if (
        spots.some((spot) => !isStitched(spot)) &&
        !variant.printAreas.some((area) => !area.placement.includes("label") && !area.placement.startsWith("embroidery_"))
      ) {
        return false;
      }
      if (chosen?.colorCode && variant.colorCode) return variant.colorCode === chosen.colorCode;
      return variant.id === madeIn;
    })
    .map((variant) => {
      const price = priceOf(variant);
      return {
        variantId: variant.id,
        label: variant.size,
        retailCents: price?.unitCents ?? Number(row.retail_cents),
        makingCents: price?.makingCents ?? null,
      };
    });
  const chosenPrints =
    !chosen ||
    spots.every((spot) => isStitched(spot)) ||
    chosen.printAreas.some((area) => !area.placement.includes("label") && !area.placement.startsWith("embroidery_"));
  if (
    chosen?.inStock !== false &&
    (!chosen || stitchesIn(chosen, spots)) &&
    chosenPrints &&
    !sizes.some((size) => size.variantId === madeIn)
  ) {
    sizes.push({
      variantId: row.variant_id,
      label: row.size_label,
      retailCents: Number(row.retail_cents),
      makingCents: null,
    });
  }
  return {
    ...summary(row),
    // The size it was made in, as this printer names it, so the page starts on it.
    variantId: madeIn,
    placements: spots.map((spot) => spot.placement),
    sizes,
    ...(sizesMissing ? { sizesMissing: true } : {}),
    store: {
      kind: storeKindFor(row.user_id),
      houseBps: readStoreSettings().houseBps,
      // No catch: a tag that falls back to the site's name would misbrand a designer's piece.
      brand: await brandForMaker(row.user_id),
    },
  };
}

export async function readPrintFile(
  id: string,
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const sql = await getSql();
  const rows = await sql<{
    mime: string;
    data_base64: string;
  }>`select mime, data_base64 from print_files where id = ${id}`;
  const row = rows[0];
  if (!row) return null;
  const binary = atob(row.data_base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return { mime: row.mime, bytes };
}
