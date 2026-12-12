import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { rackPiece } from "../social/rack.server.ts";
import { readFamily, remixDesign } from "../social/remix.server.ts";
import { earningsFor } from "../stores/stores.server.ts";
import { addToCart, listCart, priceCart } from "./cart.server.ts";
import {
  deleteDraft,
  deleteDraftRow,
  getDesign,
  getShopDesign,
  listShop,
  publishDesign,
  saveDesign,
  unpublishDesign,
} from "./designs.server.ts";
import { completeSandboxPayment, startCheckout } from "./orders.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { RECIPIENT, TEE, seedDesign, seedUser } from "../../test/seed.ts";

/**
 * A designer takes their own piece off the rack, and deletes drafts nobody ordered or
 * remixed. Nothing anyone paid for, or started paying for, changes.
 */

const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };
const NOT_YOURS = "That piece isn't one of yours.";

async function statusOf(designId: string): Promise<string | undefined> {
  const sql = await getSql();
  const rows = await sql<{ status: string }>`select status from designs where id = ${designId}`;
  return rows[0]?.status;
}

async function count(table: string, column: string, value: string): Promise<number> {
  const sql = await getSql();
  // Table and column names come from this file only.
  const rows = await sql.query<{ n: number }>(
    `select count(*)::int as n from ${table} where ${column} = $1`,
    [value],
  );
  return Number(rows[0]?.n ?? 0);
}

async function openReport(designId: string, status = "open"): Promise<void> {
  const sql = await getSql();
  await sql`
    insert into reports (id, reporter_id, kind, target_id, reason, status)
    values (${crypto.randomUUID()}, 'cy', 'piece', ${designId}, 'other', ${status})
  `;
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
  await seedUser("cy");
});

describe("taking a piece off the rack", () => {
  it("puts it back to draft, off every public list, still in the owner's saved pieces", async () => {
    const piece = await seedDesign("ada", { published: true });
    expect((await listShop()).map((item) => item.id)).toContain(piece.id);

    const down = await unpublishDesign("ada", piece.id);
    expect(down).toMatchObject({ id: piece.id, status: "draft" });
    expect((await listShop()).map((item) => item.id)).not.toContain(piece.id);
    await expect(getShopDesign(piece.slug)).rejects.toThrow("That piece is not on the rack.");
    await expect(rackPiece(null, piece.slug)).rejects.toThrow("That piece is not on the rack.");
    expect(await getDesign("ada", piece.id)).toMatchObject({ id: piece.id, status: "draft" });

    // A second tap is safe.
    expect(await unpublishDesign("ada", piece.id)).toMatchObject({ id: piece.id, status: "draft" });
  });

  it("refuses someone else's piece and changes nothing", async () => {
    const piece = await seedDesign("ada", { published: true });
    await expect(unpublishDesign("bo", piece.id)).rejects.toThrow(NOT_YOURS);
    await expect(unpublishDesign("bo", "nope")).rejects.toThrow(NOT_YOURS);
    expect(await statusOf(piece.id)).toBe("published");
  });

  it("comes down while a report is open, and can't go back up until the shop settles it", async () => {
    const piece = await seedDesign("ada", { published: true });
    await openReport(piece.id);
    expect(await unpublishDesign("ada", piece.id)).toMatchObject({ status: "draft" });
    await expect(publishDesign("ada", piece.id)).rejects.toThrow(
      "The shop is looking at a report on this piece. Try again once it's settled.",
    );
    expect(await statusOf(piece.id)).toBe("draft");

    const sql = await getSql();
    await sql`update reports set status = 'kept' where target_id = ${piece.id}`;
    expect(await publishDesign("ada", piece.id)).toMatchObject({ status: "published" });
  });

  it("doesn't stop a live piece under an open report from being saved and published again", async () => {
    const piece = await seedDesign("ada", { published: true });
    await openReport(piece.id);
    // The studio's "Put it on the rack" saves, then publishes.
    await saveDesign("ada", {
      id: piece.id,
      title: "Crown Tee again",
      productId: TEE.productId,
      variantId: TEE.variantId,
      placement: "front",
      layers: [{ id: "t1", type: "text", text: "AGAIN", x: 0.5, y: 0.4, scale: 1, rotation: 0 }],
      printFile: pngDataUrl(1800, 2400),
      mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    });
    expect(await publishDesign("ada", piece.id)).toMatchObject({
      status: "published",
      title: "Crown Tee again",
    });
  });

  it("keeps strangers' bag lines, marked not for sale; checkout refuses them; the owner can still buy", async () => {
    const piece = await seedDesign("ada", { published: true, title: "Night Bus" });
    await addToCart("bo", piece.id, TEE.variantId);
    await addToCart("ada", piece.id, TEE.variantId);
    expect((await listCart("bo"))[0]?.forSale).toBe(true);

    await unpublishDesign("ada", piece.id);
    expect(await count("cart_items", "design_id", piece.id)).toBe(2);
    const [line] = await listCart("bo");
    expect(line).toMatchObject({ designId: piece.id, forSale: false });
    await expect(priceCart("bo")).rejects.toThrow(
      '"Night Bus" is no longer for sale. Remove it from your bag to check out.',
    );
    expect((await listCart("ada"))[0]).toMatchObject({ designId: piece.id, forSale: true });
  });

  it("lets a checkout started before it complete and pay the maker the same", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const sql = await getSql();
    const splitsBefore = await sql`select * from sale_splits where order_id = ${started.orderId}`;
    const waiting = await earningsFor("ada");

    await unpublishDesign("ada", piece.id);
    expect(await completeSandboxPayment("bo", started.orderId)).toEqual({
      orderId: started.orderId,
      status: "submitted",
    });
    const splitsAfter = await sql`select * from sale_splits where order_id = ${started.orderId}`;
    expect(splitsAfter).toEqual(splitsBefore);
    const owed = Number((splitsBefore[0] as { maker_cents: number }).maker_cents);
    expect(waiting).toMatchObject({ waitingCents: owed, owedCents: 0 });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: owed, piecesSold: 1, waitingCents: 0 });
  });

  it("keeps a remix's credit to its maker, as an earlier piece", async () => {
    await sql_profile("ada", "ada", "Ada Royal");
    const source = await seedDesign("ada", { published: true });
    const { designId } = await remixDesign("bo", source.slug);
    const sql = await getSql();
    await sql`update designs set status = 'published' where id = ${designId}`;
    const [remix] = await sql<{ slug: string }>`select slug from designs where id = ${designId}`;

    await unpublishDesign("ada", source.id);
    const family = await readFamily(remix?.slug ?? "");
    expect(family.chain[0]).toMatchObject({
      title: "An earlier piece",
      slug: null,
      onRack: false,
      maker: { name: "Ada Royal" },
    });
  });
});

async function sql_profile(userId: string, handle: string, name: string): Promise<void> {
  const sql = await getSql();
  await sql`insert into profiles (user_id, handle, display_name) values (${userId}, ${handle}, ${name})`;
}

describe("deleting a draft", () => {
  it("removes a clean draft with its own bag lines, crowns, votes and lineage, and keeps its print files", async () => {
    const source = await seedDesign("bo", { published: true });
    const { designId } = await remixDesign("ada", source.slug);
    const draft = await getDesign("ada", designId);
    const piece = await seedDesign("ada");
    const sql = await getSql();
    await addToCart("ada", piece.id, TEE.variantId);
    await sql`insert into crowns (user_id, design_id) values ('cy', ${piece.id})`;
    await sql`insert into tag_scans (design_id, day, scans) values (${piece.id}, '2026-12-12', 3)`;
    const files = await count("print_files", "user_id", "ada");
    expect(files).toBeGreaterThan(0);

    expect(await deleteDraft("ada", piece.id)).toEqual({ deleted: true });
    expect(await statusOf(piece.id)).toBeUndefined();
    expect(await count("cart_items", "design_id", piece.id)).toBe(0);
    expect(await count("crowns", "design_id", piece.id)).toBe(0);
    expect(await count("tag_scans", "design_id", piece.id)).toBe(0);
    expect(await count("print_files", "user_id", "ada")).toBe(files);

    // A remix draft goes with its own lineage row. The piece it came from is untouched.
    expect(await count("design_lineage", "design_id", draft.id)).toBe(1);
    expect(await deleteDraft("ada", draft.id)).toEqual({ deleted: true });
    expect(await count("design_lineage", "design_id", draft.id)).toBe(0);
    expect(await statusOf(source.id)).toBe("published");
  });

  it("refuses someone else's piece and changes nothing", async () => {
    const piece = await seedDesign("ada");
    await expect(deleteDraft("bo", piece.id)).rejects.toThrow(NOT_YOURS);
    await expect(deleteDraft("bo", "nope")).rejects.toThrow(NOT_YOURS);
    expect(await statusOf(piece.id)).toBe("draft");
  });

  it("refuses a piece on the rack", async () => {
    const piece = await seedDesign("ada", { published: true });
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(
      "Take it off the rack first, then delete it.",
    );
    expect(await statusOf(piece.id)).toBe("published");
  });

  const ORDERED =
    "Someone has ordered this piece, so it stays with your saved pieces. It's off the rack.";

  it("refuses a draft someone ordered, even before they paid", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    await startCheckout("bo", STANDARD);
    await unpublishDesign("ada", piece.id);
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(ORDERED);
    expect(await statusOf(piece.id)).toBe("draft");
  });

  it("refuses a draft named on an older order that has no split rows", async () => {
    const piece = await seedDesign("ada");
    const sql = await getSql();
    // Orders before stores (0025) carry the design only in items_json, written by Postgres with a space.
    const items = `[{"title": "Crown Tee", "designId": "${piece.id}", "quantity": 1}]`;
    await sql`
      insert into orders (id, user_id, status, currency, subtotal_cents, shipping_cents, total_cents,
        shipping_method, recipient_json, items_json, provider, payment_provider, payment_status, sandbox)
      values ('old-1', 'bo', 'submitted', 'USD', 4400, 845, 5245, 'STANDARD', '{}', ${items},
        'sandbox', 'sandbox', 'paid', true)
    `;
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(ORDERED);
    expect(await statusOf(piece.id)).toBe("draft");
  });

  const REMIXED = "Other people remixed this piece, so it stays, to keep their credit. It's off the rack.";

  it("refuses a draft that is the parent of a remix", async () => {
    const piece = await seedDesign("ada", { published: true });
    await remixDesign("bo", piece.slug);
    await unpublishDesign("ada", piece.id);
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(REMIXED);
    expect(await statusOf(piece.id)).toBe("draft");
  });

  it("refuses a draft that is the root of a line of remixes", async () => {
    const piece = await seedDesign("ada");
    const sql = await getSql();
    await sql`insert into design_lineage (design_id, parent_id, root_id) values (${(await seedDesign("bo")).id}, 'gone', ${piece.id})`;
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(REMIXED);
    expect(await statusOf(piece.id)).toBe("draft");
  });

  it("refuses a draft people voted on in a battle", async () => {
    const piece = await seedDesign("ada");
    const other = await seedDesign("bo");
    const sql = await getSql();
    await sql`
      insert into battle_votes (id, voter_id, pair_key, winner_id, loser_id)
      values ('v1', 'cy', ${[piece.id, other.id].sort().join(":")}, ${other.id}, ${piece.id})
    `;
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(
      "People voted on this piece in a battle, so it stays with your saved pieces. It's off the rack.",
    );
    expect(await statusOf(piece.id)).toBe("draft");
  });

  it("refuses a label piece", async () => {
    const piece = await seedDesign("ada");
    const sql = await getSql();
    await sql`insert into label_stock (piece_key, design_id) values ('label-one', ${piece.id})`;
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(NOT_YOURS);
    expect(await statusOf(piece.id)).toBe("draft");
  });

  it("refuses while a report on it is open, and not once it is settled", async () => {
    const piece = await seedDesign("ada");
    await openReport(piece.id);
    await expect(deleteDraft("ada", piece.id)).rejects.toThrow(
      "The shop is looking at a report on this piece. Try again once it's settled.",
    );
    expect(await statusOf(piece.id)).toBe("draft");

    const sql = await getSql();
    await sql`update reports set status = 'kept' where target_id = ${piece.id}`;
    expect(await deleteDraft("ada", piece.id)).toEqual({ deleted: true });
  });

  it("the final statement itself refuses whatever lands after the checks", async () => {
    const piece = await seedDesign("ada");
    const other = await seedDesign("bo");
    const sql = await getSql();
    // Each case is written as if it landed between deleteDraft's checks and its delete,
    // then undone, so the next case meets a clean draft.
    const cases: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      [
        "a checkout's split",
        () => sql`
          insert into sale_splits (order_id, line_key, design_id, store_id, store_kind, maker_id,
            quantity, unit_cents, gross_cents, making_cents, card_fee_cents, house_bps, house_cents, maker_cents)
          values ('late', 'l1', ${piece.id}, 'store-ada', 'designer', 'ada', 1, 4400, 4400, 1975, 158, 0, 0, 2267)
        `,
        () => sql`delete from sale_splits where order_id = 'late'`,
      ],
      ...(['"designId":"', '"designId": "'] as const).map(
        (spelling, index): [string, () => Promise<unknown>, () => Promise<unknown>] => [
          `an older order spelled ${spelling}`,
          () => sql`
            insert into orders (id, user_id, status, currency, subtotal_cents, shipping_cents, total_cents,
              shipping_method, recipient_json, items_json, provider, payment_provider, payment_status, sandbox)
            values (${`legacy-${index}`}, 'bo', 'submitted', 'USD', 4400, 845, 5245, 'STANDARD', '{}',
              ${`[{"title": "Crown Tee", ${spelling}${piece.id}", "quantity": 1}]`}, 'sandbox', 'sandbox', 'paid', true)
          `,
          () => sql`delete from orders where id = ${`legacy-${index}`}`,
        ],
      ),
      [
        "a battle vote it won",
        () => sql`insert into battle_votes (id, voter_id, pair_key, winner_id, loser_id)
          values ('won', 'cy', 'pair-won', ${piece.id}, ${other.id})`,
        () => sql`delete from battle_votes where id = 'won'`,
      ],
      [
        "a battle vote it lost",
        () => sql`insert into battle_votes (id, voter_id, pair_key, winner_id, loser_id)
          values ('lost', 'cy', 'pair-lost', ${other.id}, ${piece.id})`,
        () => sql`delete from battle_votes where id = 'lost'`,
      ],
      [
        "a remix with it as parent only",
        () => sql`insert into design_lineage (design_id, parent_id, root_id) values (${other.id}, ${piece.id}, 'someone-else')`,
        () => sql`delete from design_lineage where design_id = ${other.id}`,
      ],
      [
        "a remix with it as root only",
        () => sql`insert into design_lineage (design_id, parent_id, root_id) values (${other.id}, 'someone-else', ${piece.id})`,
        () => sql`delete from design_lineage where design_id = ${other.id}`,
      ],
      [
        "label stock",
        () => sql`insert into label_stock (piece_key, design_id) values ('label-two', ${piece.id})`,
        () => sql`delete from label_stock where piece_key = 'label-two'`,
      ],
      [
        "an open report",
        () => openReport(piece.id),
        () => sql`update reports set status = 'kept' where target_id = ${piece.id}`,
      ],
      [
        "publishing it",
        () => sql`update designs set status = 'published' where id = ${piece.id}`,
        () => sql`update designs set status = 'draft' where id = ${piece.id}`,
      ],
    ];
    for (const [name, land, undo] of cases) {
      await land();
      expect(await deleteDraftRow("ada", piece.id), name).toBe(false);
      expect(await statusOf(piece.id), name).toBeDefined();
      await undo();
    }

    // With nothing in the way, it deletes, and only the owner's draft.
    expect(await deleteDraftRow("bo", piece.id)).toBe(false);
    expect(await deleteDraftRow("ada", piece.id)).toBe(true);
    expect(await statusOf(piece.id)).toBeUndefined();
  });
});
