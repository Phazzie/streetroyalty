import { askClaudeTry, claudeReady } from "../ai/claude.server.ts";
import { admit, giveBack, remaining } from "../ai/guard.server.ts";
import { pickCodes, pickExtras, type BrandChoices } from "../brand/brand-choices.ts";
import { brandChoices, type BrandChoicesRead } from "../brand/brand-choices.server.ts";
import { isStoreFront } from "../brand/fronts.ts";
import { kitWithLook, parseKit, type BrandKit } from "../brand/kit.ts";
import { storeKit, storeOwner, type StoreOwner } from "../brand/store-kit.ts";
import { getSql, type Sql } from "../db.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import type { CatalogProduct, PodProvider } from "../pod/types.ts";
import { ensureProfile } from "../social/makers.server.ts";
import { DATA_MARKER, pictureAddress } from "../social/picture.ts";
import {
  activePrinter,
  catalogLookupId,
  findVariant,
  type PrinterId,
} from "../studio/garment-bridge.ts";
import type { DesignRow } from "../studio/shared.server.ts";
import {
  cleanLook,
  describePrompt,
  describeSystemPrompt,
  DESCRIBE_MAX,
  FONTS,
  parseDescribedLook,
  type Font,
  type StoreLook,
} from "./look.ts";
import { livePriceRules, pricePiece, type PiecePrice } from "./price.server.ts";
import type { PriceRules } from "./pricing.ts";
import {
  earningsFor,
  ensureStore,
  type Earnings,
  type StoreKind,
} from "./stores.server.ts";

export type StorePiece = {
  id: string;
  title: string;
  slug: string;
  mockupUrl: string | null;
  colorHex: string;
  productName: string;
  sizeLabel: string;
  /** What a buyer pays now, in the size it was made in. Null when the printer has no price. */
  priceCents: number | null;
  siteCents: number | null;
  floorCents: number | null;
  makingCents: number | null;
};

export type MyStore = {
  handle: string;
  name: string;
  kind: StoreKind;
  look: StoreLook;
  pieces: StorePiece[];
  earnings: Earnings;
  /** The store rules and the card fee in use, so the price box counts what the server does. */
  rules: Required<PriceRules>;
  /** The whole brand kit, with the look's fields in it. */
  kit: BrandKit;
  /** Why the kit can't be edited here: a house shop's ships with the site, or newer code saved it. */
  kitLocked: "house" | "newer" | null;
  /** The inks, blank colours and spots the kit may pick from. */
  choices: BrandChoices;
};

/**
 * Every column pricing reads, and only a marker in place of a data-URL picture: the list
 * links each picture by its own address (pictureAddress), so the picture never leaves the
 * database here.
 */
export async function myRows(sql: Sql, ownerId: string): Promise<DesignRow[]> {
  return sql<DesignRow>`
    select id, user_id, collection_id, title, slug, status, product_id, product_name,
      product_type, variant_id, variant_label, color_name, color_hex, size_label, placement,
      technique, layers_json, print_file_id, retail_cents, currency, provider_product_id,
      template_id, provider, provider_catalog_id, provider_variant_id, garment_json,
      spots_json, set_id, blurb, tags_json, store_id, price_delta_cents, updated_at,
      case when left(mockup_url, 5) = ${DATA_MARKER} then ${DATA_MARKER} else mockup_url end
        as mockup_url
    from designs where user_id = ${ownerId} and status = 'published'
    order by updated_at desc, id desc limit 200
  `;
}

/**
 * Each row's price, from one catalog read per product however many pieces share it. A
 * product that can't be read is logged once and leaves its pieces unpriced, as before.
 */
async function pricesFor(rows: DesignRow[]): Promise<Map<string, PiecePrice | null>> {
  const prices = new Map<string, PiecePrice | null>();
  if (rows.length === 0) return prices;
  let printer: PrinterId;
  let provider: PodProvider;
  try {
    printer = activePrinter(readPodMode(process.env));
    provider = getPodProvider();
  } catch (error) {
    // No printer set up: every price stays empty, as when each lookup failed on its own.
    console.error("store prices", { lookup: null, message: messageOf(error) });
    return prices;
  }
  const groups = new Map<string, DesignRow[]>();
  for (const row of rows) {
    let lookup: string | null = null;
    try {
      lookup = catalogLookupId(printer, row.template_id ?? row.product_id, row.provider_catalog_id);
    } catch (error) {
      console.error("store prices", { id: row.id, message: messageOf(error) });
    }
    if (lookup) groups.set(lookup, [...(groups.get(lookup) ?? []), row]);
  }
  await Promise.all(
    [...groups].map(async ([lookup, group]) => {
      let product: CatalogProduct;
      try {
        product = await provider.getProduct(lookup);
      } catch (error) {
        console.error("store prices", { lookup, message: messageOf(error) });
        return;
      }
      for (const row of group) {
        try {
          prices.set(row.id, priceWith(row, product, printer));
        } catch (error) {
          // A row saved under older rules (no layers, say) can't be priced. Only it goes blank.
          console.error("store prices", { id: row.id, message: messageOf(error) });
        }
      }
    }),
  );
  return prices;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What basePrice works out, from a product already read. Null when there's no price. */
function priceWith(row: DesignRow, product: CatalogProduct, printer: PrinterId): PiecePrice | null {
  const variant = findVariant(product, printer, row.variant_id);
  return variant ? pricePiece(row, product, variant) : null;
}

async function myPieces(ownerId: string): Promise<StorePiece[]> {
  const sql = await getSql();
  const rows = await myRows(sql, ownerId);
  const prices = await pricesFor(rows);
  return rows.map((row) => {
    const price = prices.get(row.id) ?? null;
    return {
      id: row.id,
      title: row.title,
      slug: row.slug,
      mockupUrl: pictureAddress(row.id, row.mockup_url, row.updated_at),
      colorHex: row.color_hex,
      productName: row.product_name,
      sizeLabel: row.size_label,
      priceCents: price?.unitCents ?? null,
      siteCents: price?.siteCents ?? null,
      floorCents: price?.floorCents ?? null,
      makingCents: price?.makingCents ?? null,
    };
  });
}

/** Everything the "Your store" page needs, for the signed-in owner only. */
export async function myStore(ownerId: string): Promise<MyStore> {
  const profile = await ensureProfile(ownerId);
  const store = await ensureStore(ownerId);
  const [pieces, earnings, { choices }] = await Promise.all([
    myPieces(ownerId),
    earningsFor(ownerId),
    brandChoices(),
  ]);
  const read = storeKit(store, storeOwner(ownerId, store.name, profile));
  return {
    handle: profile.handle,
    name: profile.display_name,
    kind: store.kind,
    look: read.look,
    pieces,
    earnings,
    rules: livePriceRules(),
    kit: read.kit,
    kitLocked: read.house ? "house" : read.refused ? "newer" : null,
    choices,
  };
}

/** The look with its lead pieces kept to the owner's own pieces on the rack. */
async function withOwnLead(sql: Sql, ownerId: string, look: StoreLook): Promise<StoreLook> {
  if (look.lead.length === 0) return look;
  const owned = await sql<{ id: string }>`
    select id from designs
    where user_id = ${ownerId} and status = 'published' and id = any(string_to_array(${look.lead.join(",")}, ','))
  `;
  const mine = new Set(owned.map((row) => row.id));
  return { ...look, lead: look.lead.filter((id) => mine.has(id)) };
}

/**
 * Saves the owner's look. Lead pieces must be their own pieces on the rack. The kit is saved
 * beside it, except for a house shop (its kit is its file) or a kit too new for this code.
 */
export async function saveLook(ownerId: string, input: unknown): Promise<StoreLook> {
  const profile = await ensureProfile(ownerId);
  const store = await ensureStore(ownerId);
  const sql = await getSql();
  const look = await withOwnLead(sql, ownerId, cleanLook(input));
  const lookJson = JSON.stringify(look);
  const next = storeKit(
    { look_json: lookJson, kit_json: store.kit_json },
    storeOwner(ownerId, store.name, profile),
  );
  if (!next.house && !next.refused) {
    // Only over the kit_json read above: one written since (newer code, mid-deploy) is kept.
    const saved = await sql<{ id: string }>`
      update stores
      set look_json = ${lookJson}, kit_json = ${JSON.stringify(next.kit)}, updated_at = now()
      where id = ${store.id} and owner_id = ${ownerId}
        and kit_json is not distinct from ${store.kit_json}
      returning id
    `;
    if (saved.length > 0) return look;
  }
  await sql`
    update stores set look_json = ${lookJson}, updated_at = now()
    where id = ${store.id} and owner_id = ${ownerId}
  `;
  return look;
}

/** The brand fields the editor sends. A field left out, or of the wrong kind, keeps the kit's. */
export type KitFields = {
  extra?: unknown;
  garmentColors?: unknown;
  typeBody?: unknown;
  tagline?: unknown;
  avoidWords?: unknown;
  markSpots?: unknown;
  front?: unknown;
};

export type KitSaveInput = { look?: unknown; kit?: KitFields };

export type KitSave = {
  look: StoreLook;
  /** Read back from the row after the save. */
  kit: BrandKit;
  /** False when only the look was written: a house shop, or a kit newer code wrote. */
  kitSaved: boolean;
};

/**
 * The next kit from the current one and the editor's fields. Colours, blank colours and
 * spots must be real ones from the choices (names from the list); when the choices couldn't
 * all be read, what the kit already holds is still allowed. The look's fields come from the look.
 */
function nextKit(
  current: BrandKit,
  fields: KitFields,
  look: StoreLook,
  { choices, complete }: BrandChoicesRead,
): BrandKit {
  const kept = complete ? null : current;
  const extra = Array.isArray(fields.extra)
    ? pickExtras(fields.extra, choices, kept?.palette.extra)
    : current.palette.extra;
  const garmentColors = Array.isArray(fields.garmentColors)
    ? pickCodes(fields.garmentColors, [
        ...choices.garments.map((garment) => garment.code),
        ...(kept?.garmentColors ?? []),
      ])
    : current.garmentColors;
  const markSpots = Array.isArray(fields.markSpots)
    ? pickCodes(fields.markSpots, [
        ...choices.spots.map((spot) => spot.placement),
        ...(kept?.rules.markSpots ?? []),
      ])
    : current.rules.markSpots;
  const kit = parseKit(
    {
      ...current,
      palette: { ...current.palette, extra },
      garmentColors,
      voice: {
        tagline: typeof fields.tagline === "string" ? fields.tagline : current.voice.tagline,
        avoidWords: Array.isArray(fields.avoidWords) ? fields.avoidWords : current.voice.avoidWords,
      },
      rules: { ...current.rules, markSpots },
      front: isStoreFront(fields.front) ? fields.front : current.front,
    },
    "user",
  );
  const withLook = kitWithLook(kit, look);
  // After the look, which would otherwise set a body face that matched the old headline.
  const body = fields.typeBody;
  return typeof body === "string" && Object.hasOwn(FONTS, body)
    ? { ...withLook, type: { ...withLook.type, body: body as Font } }
    : withLook;
}

async function rereadKit(sql: Sql, storeId: string, owner: StoreOwner): Promise<BrandKit> {
  const rows = await sql<{ look_json: string | null; kit_json: string | null }>`
    select look_json, kit_json from stores where id = ${storeId} and owner_id = ${owner.id}
  `;
  return storeKit(rows[0] ?? null, owner).kit;
}

/**
 * Saves the owner's look and brand kit together. The look is handled as saveLook handles
 * it. A house shop (its kit is its file) or a kit too new for this code gets its look only.
 */
export async function saveKit(ownerId: string, input: KitSaveInput): Promise<KitSave> {
  const profile = await ensureProfile(ownerId);
  const store = await ensureStore(ownerId);
  const sql = await getSql();
  const look = await withOwnLead(sql, ownerId, cleanLook(input?.look));
  const lookJson = JSON.stringify(look);
  const owner = storeOwner(ownerId, store.name, profile);
  const current = storeKit(store, owner);
  if (!current.house && !current.refused) {
    const fields = input?.kit && typeof input.kit === "object" ? input.kit : {};
    const next = nextKit(current.kit, fields, look, await brandChoices());
    // Only over the kit_json read above, as saveLook does.
    const saved = await sql<{ id: string }>`
      update stores
      set look_json = ${lookJson}, kit_json = ${JSON.stringify(next)}, updated_at = now()
      where id = ${store.id} and owner_id = ${ownerId}
        and kit_json is not distinct from ${store.kit_json}
      returning id
    `;
    if (saved.length > 0)
      return { look, kit: await rereadKit(sql, store.id, owner), kitSaved: true };
  }
  await sql`
    update stores set look_json = ${lookJson}, updated_at = now()
    where id = ${store.id} and owner_id = ${ownerId}
  `;
  return { look, kit: await rereadKit(sql, store.id, owner), kitSaved: false };
}

export type DescribeResult =
  | { ok: true; look: StoreLook; textLeft: number; claudeDay?: import("../ai/claude-day-text.ts").ClaudeDay }
  | { ok: false; kind: "unavailable" | "limit" | "missed"; claudeDay?: import("../ai/claude-day-text.ts").ClaudeDay };

/**
 * "Describe your store": the designer says the mood in a sentence, and Claude picks from the
 * same menu they could pick from by hand. One of their daily text asks. Nothing is saved:
 * the page shows it as a preview and the designer keeps it or not.
 */
export async function describeStore(
  ownerId: string,
  input: { description?: unknown; current?: unknown },
): Promise<DescribeResult> {
  const description = String(input.description ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DESCRIBE_MAX);
  if (description.length < 3) throw new Error("Say a few words about the store first.");
  const profile = await ensureProfile(ownerId);
  const { claudeDayField } = await import("../ai/claude-day.server.ts");
  if (!claudeReady()) return { ok: false, kind: "unavailable" };
  // One moment for the count and any give-back, so a call that spans midnight gives back to its own day.
  const counted = new Date();
  const verdict = await admit("text", ownerId, counted);
  if (verdict !== "ok") return { ok: false, kind: verdict, ...(await claudeDayField(ownerId)) };
  const tried = await askClaudeTry({
    system: describeSystemPrompt(),
    messages: [{ role: "user", content: describePrompt(profile.display_name, description) }],
    maxTokens: 600,
    effort: "low",
    userId: ownerId,
  });
  const answer = tried.answer;
  const look = answer ? parseDescribedLook(answer.text, cleanLook(input.current)) : null;
  if (!look) {
    // Nothing billed, nothing counted. A billed answer that won't parse keeps its use.
    if (!tried.billed) await giveBack("text", ownerId, counted);
    return { ok: false, kind: "missed", ...(await claudeDayField(ownerId)) };
  }
  return { ok: true, look, textLeft: await remaining("text", ownerId), ...(await claudeDayField(ownerId)) };
}
