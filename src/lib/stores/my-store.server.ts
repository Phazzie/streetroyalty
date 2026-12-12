import { askClaude, claudeReady } from "../ai/claude.server.ts";
import { admit, remaining } from "../ai/guard.server.ts";
import { storeKit, storeOwner } from "../brand/store-kit.ts";
import { getSql } from "../db.ts";
import { ensureProfile } from "../social/makers.server.ts";
import type { DesignRow } from "../studio/shared.server.ts";
import {
  cleanLook,
  describePrompt,
  describeSystemPrompt,
  DESCRIBE_MAX,
  parseDescribedLook,
  type StoreLook,
} from "./look.ts";
import { livePriceRules } from "./price.server.ts";
import type { PriceRules } from "./pricing.ts";
import {
  basePrice,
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
};

async function myPieces(ownerId: string): Promise<StorePiece[]> {
  const sql = await getSql();
  const rows = await sql<DesignRow>`
    select * from designs where user_id = ${ownerId} and status = 'published'
    order by updated_at desc limit 60
  `;
  return Promise.all(
    rows.map(async (row) => {
      const price = await basePrice(row).catch(() => null);
      return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        mockupUrl: row.mockup_url,
        colorHex: row.color_hex,
        productName: row.product_name,
        sizeLabel: row.size_label,
        priceCents: price?.unitCents ?? null,
        siteCents: price?.siteCents ?? null,
        floorCents: price?.floorCents ?? null,
        makingCents: price?.makingCents ?? null,
      };
    }),
  );
}

/** Everything the "Your store" page needs, for the signed-in owner only. */
export async function myStore(ownerId: string): Promise<MyStore> {
  const profile = await ensureProfile(ownerId);
  const store = await ensureStore(ownerId);
  const [pieces, earnings] = await Promise.all([myPieces(ownerId), earningsFor(ownerId)]);
  return {
    handle: profile.handle,
    name: profile.display_name,
    kind: store.kind,
    look: storeKit(store, storeOwner(ownerId, store.name, profile)).look,
    pieces,
    earnings,
    rules: livePriceRules(),
  };
}

/**
 * Saves the owner's look. Lead pieces must be their own pieces on the rack. The kit is saved
 * beside it, except for a house shop (its kit is its file) or a kit too new for this code.
 */
export async function saveLook(ownerId: string, input: unknown): Promise<StoreLook> {
  const look = cleanLook(input);
  const profile = await ensureProfile(ownerId);
  const store = await ensureStore(ownerId);
  const sql = await getSql();
  if (look.lead.length > 0) {
    const owned = await sql<{ id: string }>`
      select id from designs
      where user_id = ${ownerId} and status = 'published' and id = any(string_to_array(${look.lead.join(",")}, ','))
    `;
    const mine = new Set(owned.map((row) => row.id));
    look.lead = look.lead.filter((id) => mine.has(id));
  }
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

export type DescribeResult =
  | { ok: true; look: StoreLook; textLeft: number }
  | { ok: false; kind: "unavailable" | "limit" | "missed" };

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
  if (!claudeReady()) return { ok: false, kind: "unavailable" };
  const verdict = await admit("text", ownerId);
  if (verdict !== "ok") return { ok: false, kind: verdict };
  const answer = await askClaude({
    system: describeSystemPrompt(),
    messages: [{ role: "user", content: describePrompt(profile.display_name, description) }],
    maxTokens: 600,
    effort: "low",
    userId: ownerId,
  });
  const look = answer ? parseDescribedLook(answer.text, cleanLook(input.current)) : null;
  if (!look) return { ok: false, kind: "missed" };
  return { ok: true, look, textLeft: await remaining("text", ownerId) };
}
