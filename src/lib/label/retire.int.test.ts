import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "../db.ts";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { RECIPIENT, seedDesign, seedUser } from "../../test/seed.ts";
import { makerPage } from "../social/makers.server.ts";
import { pictureAnswer } from "../social/picture.server.ts";
import { rackList, rackPiece } from "../social/rack.server.ts";
import { readFamily, remixDesign } from "../social/remix.server.ts";
import { pieceHeadFor } from "../site/heads.server.ts";
import { sitemapData } from "../site/sitemap.server.ts";
import { addToCart, listCart, priceCart, updateCart } from "../studio/cart.server.ts";
import * as designs from "../studio/designs.server.ts";
import { getShopDesign } from "../studio/designs.server.ts";
import { completeSandboxPayment, listOrders, startCheckout } from "../studio/orders.server.ts";
import {
  ALL_LAUNCH_PIECES,
  CHEY_MAKER,
  CHEY_PIECES,
  LABEL_MAKER,
  LABEL_ON_RACK,
  LAUNCH_PIECES,
  onRack,
} from "./launch.ts";
import {
  ensureLabelStock,
  resetLabelStockForTests,
  settleLabelRack,
  stockLabel,
} from "./stock.server.ts";

/**
 * Street Royalty's launch pieces come off the rack through one switch, and go back on
 * through the same one. Nothing is deleted, and nothing anyone bought, bagged or remixed breaks.
 */

const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };
const OFF_RACK = "That piece is not on the rack.";

type Row = {
  id: string;
  slug: string;
  title: string;
  status: string;
  variant_id: string;
  updated_at: string;
};

async function piecesOf(userId: string): Promise<Row[]> {
  const sql = await getSql();
  return sql<Row>`
    select id, slug, title, status, variant_id, updated_at::text as updated_at
    from designs where user_id = ${userId} order by id
  `;
}

async function rowCount(table: "designs" | "label_stock"): Promise<number> {
  const sql = await getSql();
  const rows = await sql.query<{ n: number }>(`select count(*)::int as n from ${table}`, []);
  return Number(rows[0]?.n ?? 0);
}

async function report(designId: string, status: "removed" | "open"): Promise<void> {
  const sql = await getSql();
  await sql`
    insert into reports (id, reporter_id, kind, target_id, reason, status)
    values (${crypto.randomUUID()}, 'cy', 'piece', ${designId}, 'other', ${status})
  `;
}

/** Production as it stands: all 12 launch pieces on the rack, and one designer's piece. */
async function productionLike() {
  const stocked = await stockLabel(ALL_LAUNCH_PIECES);
  expect(stocked.failed).toEqual([]);
  const ada = await seedDesign("ada", { published: true, title: "Ada's Own" });
  const label = await piecesOf(LABEL_MAKER.id);
  expect(label).toHaveLength(LAUNCH_PIECES.length);
  return { ada, label, chey: await piecesOf(CHEY_MAKER.id) };
}

beforeEach(async () => {
  await truncateAll();
  resetLabelStockForTests();
  await seedUser("ada");
  await seedUser("bo");
  await seedUser("cy");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the switch", () => {
  it("keeps the label's pieces off the rack and Chey Society's on", () => {
    expect(LABEL_ON_RACK).toBe(false);
    expect(LAUNCH_PIECES.every((piece) => !onRack(piece))).toBe(true);
    expect(CHEY_PIECES.every((piece) => onRack(piece))).toBe(true);
    expect(ALL_LAUNCH_PIECES.every((piece) => onRack(piece, true))).toBe(true);
    expect(CHEY_PIECES.every((piece) => onRack(piece, false))).toBe(true);
  });
});

describe("a fresh database", () => {
  it("makes Chey Society's pieces only, and never the label's account", async () => {
    const result = await stockLabel();
    expect(result.failed).toEqual([]);
    expect(result.made.sort()).toEqual(CHEY_PIECES.map((piece) => piece.key).sort());
    expect(await piecesOf(LABEL_MAKER.id)).toEqual([]);
    const sql = await getSql();
    expect(await sql`select handle from profiles where user_id = ${LABEL_MAKER.id}`).toEqual([]);
    const { pieces } = await rackList(null, "fresh");
    expect(pieces).toHaveLength(4);
    expect(new Set(pieces.map((piece) => piece.maker.handle))).toEqual(
      new Set([CHEY_MAKER.handle]),
    );
  });
});

describe("hiding the label's pieces", () => {
  it("takes down a stray published copy the stock record never noted", async () => {
    await productionLike();
    const stray = await seedDesign(LABEL_MAKER.id, { published: true, title: "Stray Copy" });
    vi.spyOn(console, "info").mockImplementation(() => {});

    const settled = await settleLabelRack(false);
    expect(settled.hidden).toContain(stray.id);
    expect((await piecesOf(LABEL_MAKER.id)).find((row) => row.id === stray.id)?.status).toBe(
      "draft",
    );
  });

  it("drafts all 8, leaves everyone else's alone, and deletes nothing", async () => {
    const { ada, label, chey } = await productionLike();
    const designsBefore = await rowCount("designs");
    const stockBefore = await rowCount("label_stock");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const settled = await settleLabelRack(false);
    expect(settled.hidden.sort()).toEqual(label.map((row) => row.id).sort());
    expect(settled).toMatchObject({ shown: [], held: [], failed: [] });
    expect(info).toHaveBeenCalledWith("[label] off the rack:", 8);
    expect((await piecesOf(LABEL_MAKER.id)).every((row) => row.status === "draft")).toBe(true);
    expect((await piecesOf(CHEY_MAKER.id)).map((row) => row.status)).toEqual(
      chey.map(() => "published"),
    );
    expect((await piecesOf("ada")).map((row) => [row.id, row.status])).toEqual([
      [ada.id, "published"],
    ]);
    expect(await rowCount("designs")).toBe(designsBefore);
    expect(await rowCount("label_stock")).toBe(stockBefore);

    // A second run changes nothing and says nothing.
    const after = await piecesOf(LABEL_MAKER.id);
    info.mockClear();
    expect(await settleLabelRack(false)).toEqual({ hidden: [], shown: [], held: [], failed: [] });
    expect(await piecesOf(LABEL_MAKER.id)).toEqual(after);
    expect(info).not.toHaveBeenCalled();
  });

  it("lists a piece it could not take down as failed, and takes down the rest", async () => {
    const { label } = await productionLike();
    vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(designs, "unpublishDesign").mockRejectedValueOnce(new Error("database blinked"));
    const settled = await settleLabelRack(false);
    expect(settled.failed).toHaveLength(1);
    expect(settled.hidden).toHaveLength(label.length - 1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("[label]"),
      settled.failed[0],
      expect.any(Error),
    );
  });

  it("is off every public surface, by link too", async () => {
    const { label } = await productionLike();
    const sql = await getSql();
    const piece = label[0]!;
    const [stored] = await sql<{
      mockup_url: string;
    }>`select mockup_url from designs where id = ${piece.id}`;
    // In practice mode the picture is stored as a data URL, so the picture route served it.
    expect(stored?.mockup_url).toMatch(/^data:/);
    expect((await pictureAnswer(piece.id)).status).toBe(200);
    expect((await makerPage(null, LABEL_MAKER.handle)) as { pieces: unknown[] }).toMatchObject({
      pieces: expect.arrayContaining([expect.objectContaining({ id: piece.id })]),
    });
    vi.spyOn(console, "info").mockImplementation(() => {});

    await settleLabelRack(false);
    const { pieces } = await rackList(null, "fresh");
    expect(pieces.some((item) => item.maker.handle === LABEL_MAKER.handle)).toBe(false);
    expect(pieces).toHaveLength(CHEY_PIECES.length + 1);
    await expect(getShopDesign(piece.slug)).rejects.toThrow(OFF_RACK);
    await expect(rackPiece(null, piece.slug)).rejects.toThrow(OFF_RACK);
    expect(await pieceHeadFor(piece.slug)).toBeNull();
    const map = await sitemapData();
    const slugs = new Set(map.pieces.map((item) => item.slug));
    expect(label.filter((row) => slugs.has(row.slug))).toEqual([]);
    expect(map.makers).not.toContain(LABEL_MAKER.handle);
    expect(map.makers).toContain(CHEY_MAKER.handle);
    const shop = await makerPage(null, LABEL_MAKER.handle);
    expect("moved" in shop ? shop : shop.pieces).toEqual([]);
    expect((await pictureAnswer(piece.id)).status).toBe(404);
  });

  it("keeps a saved bag line, not for sale, and the rest of the bag checks out", async () => {
    const { ada, label } = await productionLike();
    const piece = label[0]!;
    await addToCart("bo", piece.id, piece.variant_id);
    await addToCart("bo", ada.id, ada.variantId);
    vi.spyOn(console, "info").mockImplementation(() => {});

    await settleLabelRack(false);
    const line = (await listCart("bo")).find((item) => item.designId === piece.id);
    expect(line).toMatchObject({ forSale: false, mockupUrl: null, title: piece.title });
    await expect(priceCart("bo")).rejects.toThrow(
      `"${piece.title}" is no longer for sale. Remove it from your bag to check out.`,
    );
    await updateCart("bo", line!.id, 0);
    expect((await listCart("bo")).map((item) => item.designId)).toEqual([ada.id]);
    expect((await startCheckout("bo", STANDARD)).orderId).toBeTruthy();
  });

  it("lets a checkout started before it complete, splits unchanged", async () => {
    const { label } = await productionLike();
    const piece = label[0]!;
    await addToCart("bo", piece.id, piece.variant_id);
    const started = await startCheckout("bo", STANDARD);
    const sql = await getSql();
    const splitsBefore = await sql`select * from sale_splits where order_id = ${started.orderId}`;
    vi.spyOn(console, "info").mockImplementation(() => {});

    await settleLabelRack(false);
    expect(await completeSandboxPayment("bo", started.orderId)).toEqual({
      orderId: started.orderId,
      status: "submitted",
    });
    expect(await sql`select * from sale_splits where order_id = ${started.orderId}`).toEqual(
      splitsBefore,
    );
    const [order] = await listOrders("bo");
    expect(order?.items.map((item) => item.title)).toEqual([piece.title]);
  });

  it("keeps a remix on the rack, crediting an earlier piece, and refuses new remixes", async () => {
    const { label } = await productionLike();
    const source = label[0]!;
    const { designId } = await remixDesign("ada", source.slug);
    const sql = await getSql();
    await sql`update designs set status = 'published' where id = ${designId}`;
    const [remix] = await sql<{ slug: string }>`select slug from designs where id = ${designId}`;
    vi.spyOn(console, "info").mockImplementation(() => {});

    await settleLabelRack(false);
    expect((await rackPiece(null, remix!.slug)).id).toBe(designId);
    const family = await readFamily(remix!.slug);
    expect(family.chain[0]).toMatchObject({
      title: "An earlier piece",
      slug: null,
      onRack: false,
      maker: { name: LABEL_MAKER.name },
    });
    await expect(remixDesign("cy", source.slug)).rejects.toThrow(
      "That piece is not on the rack, so it cannot be remixed.",
    );
  });
});

describe("putting them back", () => {
  it("publishes all 8 again, and stocking makes no second copy", async () => {
    const { label } = await productionLike();
    // A piece an older list stocked and this one dropped stays down.
    const dropped = await seedDesign(LABEL_MAKER.id, { published: true, title: "Dropped Piece" });
    const sql = await getSql();
    await sql`insert into label_stock (piece_key, design_id) values ('dropped-piece', ${dropped.id})`;
    vi.spyOn(console, "info").mockImplementation(() => {});
    await settleLabelRack(false);

    const settled = await settleLabelRack(true);
    expect(settled.shown.sort()).toEqual(label.map((row) => row.id).sort());
    expect(settled).toMatchObject({ hidden: [], held: [], failed: [] });
    for (const row of label) expect((await rackPiece(null, row.slug)).id).toBe(row.id);
    expect(await stockLabel(ALL_LAUNCH_PIECES)).toEqual({ made: [], failed: [] });
    const titles = (await piecesOf(LABEL_MAKER.id)).map((row) => row.title);
    expect(titles.sort()).toEqual(
      [...LAUNCH_PIECES.map((piece) => piece.title), "Dropped Piece"].sort(),
    );
    expect((await piecesOf(LABEL_MAKER.id)).find((row) => row.id === dropped.id)?.status).toBe(
      "draft",
    );
    expect(await settleLabelRack(true)).toEqual({ hidden: [], shown: [], held: [], failed: [] });
  });

  it("keeps down a piece the shop took down or is judging, without calling it a failure", async () => {
    const { label } = await productionLike();
    vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await settleLabelRack(false);
    const [removed, judged, ...rest] = label;
    await report(removed!.id, "removed");
    await report(judged!.id, "open");

    const settled = await settleLabelRack(true);
    expect(settled.held.sort()).toEqual([removed!.id, judged!.id].sort());
    expect(settled.shown.sort()).toEqual(rest.map((row) => row.id).sort());
    expect(settled.failed).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("[label]"),
      removed!.id,
      expect.anything(),
    );
    const statuses = new Map((await piecesOf(LABEL_MAKER.id)).map((row) => [row.id, row.status]));
    expect([statuses.get(removed!.id), statuses.get(judged!.id)]).toEqual(["draft", "draft"]);
  });

  it("lists a piece that fails for any other reason as failed, and leaves it down", async () => {
    const { label } = await productionLike();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await settleLabelRack(false);
    vi.spyOn(designs, "publishDesign").mockRejectedValueOnce(new Error("Printful said no"));

    const settled = await settleLabelRack(true);
    expect(settled.failed).toHaveLength(1);
    expect(settled.held).toEqual([]);
    expect(settled.shown).toHaveLength(LAUNCH_PIECES.length - 1);
    const statuses = new Map((await piecesOf(LABEL_MAKER.id)).map((row) => [row.id, row.status]));
    expect(statuses.get(settled.failed[0]!)).toBe("draft");
    expect(label.some((row) => row.id === settled.failed[0])).toBe(true);
  });
});

describe("once per server", () => {
  const later = () => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 6 * 60 * 1000);
  };

  it("hides the label's pieces before stocking, and leaves Chey Society's up", async () => {
    await productionLike();
    vi.stubEnv("SR_LABEL_STOCK", "1");
    vi.spyOn(console, "info").mockImplementation(() => {});
    await ensureLabelStock();
    expect((await piecesOf(LABEL_MAKER.id)).map((row) => row.status)).toEqual(
      LAUNCH_PIECES.map(() => "draft"),
    );
    expect((await piecesOf(CHEY_MAKER.id)).map((row) => row.status)).toEqual(
      CHEY_PIECES.map(() => "published"),
    );
  });

  it("settles before a direct piece link or a checkout, with no rack page visited", async () => {
    const { label } = await productionLike();
    const piece = label[0]!;
    await addToCart("bo", piece.id, piece.variant_id);
    vi.stubEnv("SR_LABEL_STOCK", "1");
    vi.spyOn(console, "info").mockImplementation(() => {});

    await expect(rackPiece(null, piece.slug)).rejects.toThrow(OFF_RACK);

    resetLabelStockForTests();
    await settleLabelRack(true);
    await expect(startCheckout("bo", STANDARD)).rejects.toThrow(
      `"${piece.title}" is no longer for sale. Remove it from your bag to check out.`,
    );
    expect((await piecesOf(LABEL_MAKER.id)).every((row) => row.status === "draft")).toBe(true);
  });

  it("still stocks when settling can't read the database, and tries again later", async () => {
    vi.stubEnv("SR_LABEL_STOCK", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(db, "getSql").mockRejectedValueOnce(new Error("database is away"));
    await ensureLabelStock();
    expect(warn).toHaveBeenCalledWith("[label] settling the rack failed:", expect.any(Error));
    expect(await piecesOf(CHEY_MAKER.id)).toHaveLength(CHEY_PIECES.length);

    // The label's pieces turn up meanwhile (an old server); the retry hides them.
    vi.spyOn(console, "info").mockImplementation(() => {});
    await stockLabel(LAUNCH_PIECES);
    later();
    await ensureLabelStock();
    expect((await piecesOf(LABEL_MAKER.id)).every((row) => row.status === "draft")).toBe(true);
  });

  it("tries a failed piece again later, but not a held one", async () => {
    const { label } = await productionLike();
    vi.stubEnv("SR_LABEL_STOCK", "1");
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await settleLabelRack(false);
    await report(label[0]!.id, "removed");
    const publish = vi.spyOn(designs, "publishDesign");

    await ensureLabelStock(true);
    expect(publish).toHaveBeenCalledTimes(LAUNCH_PIECES.length);
    later();
    await ensureLabelStock(true);
    // Held only: no second run.
    expect(publish).toHaveBeenCalledTimes(LAUNCH_PIECES.length);

    resetLabelStockForTests();
    vi.mocked(Date.now).mockRestore();
    const sql = await getSql();
    await sql`update reports set status = 'kept'`;
    await settleLabelRack(false);
    publish.mockClear();
    publish.mockRejectedValueOnce(new Error("Printful said no"));
    await ensureLabelStock(true);
    const first = publish.mock.calls.length;
    later();
    await ensureLabelStock(true);
    // A failed piece: settling runs again and puts it up.
    expect(publish.mock.calls.length).toBeGreaterThan(first);
    const up = (await piecesOf(LABEL_MAKER.id)).filter((row) => row.status === "published");
    expect(up).toHaveLength(LAUNCH_PIECES.length);
  });
});
