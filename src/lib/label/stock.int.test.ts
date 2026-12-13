import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { server } from "../../test/msw/server.ts";
import { rackList, rackPiece } from "../social/rack.server.ts";
import {
  ALL_LAUNCH_PIECES,
  CHEY_MAKER,
  CHEY_PIECES,
  LABEL_MAKER,
  LAUNCH_PIECES,
  launchLayers,
  onRack,
  printName,
  type LaunchPiece,
} from "./launch.ts";
import {
  ensureLabelStock,
  launchPrint,
  resetLabelStockForTests,
  stockLabel,
} from "./stock.server.ts";

beforeEach(async () => {
  await truncateAll();
  resetLabelStockForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the label's launch pieces", () => {
  it("has a print file for every spot of every piece", async () => {
    for (const piece of ALL_LAUNCH_PIECES) {
      for (const spot of piece.spots) {
        const url = await launchPrint(piece, spot.placement);
        expect(url, printName(piece, spot.placement)).toMatch(/^data:image\/png;base64,/);
      }
    }
    await expect(launchPrint(LAUNCH_PIECES[0]!, "pocket")).rejects.toThrow(/No print file/);
  });

  it("puts every piece on the rack once, under its shop's name, priced like the cart", async () => {
    // Every launch piece can still be made and priced, on the rack or not.
    const first = await stockLabel(ALL_LAUNCH_PIECES);
    expect(first.failed).toEqual([]);
    expect(first.made).toHaveLength(ALL_LAUNCH_PIECES.length);
    expect(await stockLabel(ALL_LAUNCH_PIECES)).toEqual({ made: [], failed: [] });

    const { pieces: rack } = await rackList(null, "fresh");
    expect(rack).toHaveLength(ALL_LAUNCH_PIECES.length);
    const handles = (titles: readonly LaunchPiece[]) =>
      new Set(rack.filter((piece) => titles.some((t) => t.title === piece.title)).map((piece) => piece.maker.handle));
    expect(handles(LAUNCH_PIECES)).toEqual(new Set([LABEL_MAKER.handle]));
    expect(handles(CHEY_PIECES)).toEqual(new Set([CHEY_MAKER.handle]));
    expect(rack.every((piece) => piece.retailCents % 100 === 0)).toBe(true);

    // The hoodie prints on the back too: its rack price carries the back, as the cart will.
    const hoodie = rack.find((piece) => piece.title === "Crown Never Came Off Hoodie");
    expect(hoodie).toBeTruthy();
    const page = await rackPiece(null, hoodie!.slug);
    const chosen = page.sizes.find((size) => size.variantId === page.variantId);
    expect(chosen?.retailCents).toBe(page.retailCents);
    expect(page.colorName).toBe("Lavender");
  });

  it("gives a failed piece its claim back so it is tried again", async () => {
    const broken: LaunchPiece = { ...LAUNCH_PIECES[1]!, key: "broken", blank: "no-such-blank" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await stockLabel([broken])).toEqual({ made: [], failed: ["broken"] });
    expect(warn).toHaveBeenCalled();
    const sql = await getSql();
    expect(await sql`select * from label_stock`).toEqual([]);

    const noColour: LaunchPiece = { ...LAUNCH_PIECES[1]!, key: "no-colour", color: "plaid" };
    expect((await stockLabel([noColour])).failed).toEqual(["no-colour"]);
    const noSpots: LaunchPiece = { ...LAUNCH_PIECES[1]!, key: "no-spots", spots: [] };
    expect((await stockLabel([noSpots])).failed).toEqual(["no-spots"]);
  });

  it("takes a piece back off when it can't be published", async () => {
    const designs = await import("../studio/designs.server.ts");
    vi.spyOn(designs, "publishDesign").mockRejectedValueOnce(new Error("Printful said no"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await stockLabel([LAUNCH_PIECES[1]!])).failed).toEqual([LAUNCH_PIECES[1]!.key]);
    const sql = await getSql();
    expect(await sql`select id from designs where user_id = ${LABEL_MAKER.id}`).toEqual([]);
  });

  it("falls back to the drawn picture when Printful's photo can't be copied", async () => {
    const photo = "https://printful-upload.s3-accelerate.amazonaws.com/tmp/label/front.jpg";
    const designs = await import("../studio/designs.server.ts");
    vi.spyOn(designs, "generateMockup").mockResolvedValue({ mockupUrl: photo, status: "completed" });
    server.use(http.get(photo, () => new HttpResponse("gone", { status: 404 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const piece = LAUNCH_PIECES[1]!;
    expect(await stockLabel([piece])).toEqual({ made: [piece.key], failed: [] });
    const sql = await getSql();
    const rows = await sql<{ mockup_url: string }>`
      select mockup_url from designs where user_id = ${LABEL_MAKER.id} and title = ${piece.title}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.mockup_url).toMatch(/^data:image\/svg\+xml/);
  });

  it("stocks the rack once per server, and only outside tests unless asked", async () => {
    await ensureLabelStock();
    const sql = await getSql();
    expect(await sql`select * from label_stock`).toEqual([]);
    vi.stubEnv("SR_LABEL_STOCK", "1");
    await Promise.all([ensureLabelStock(), ensureLabelStock()]);
    const rows = await sql<{ count: number }>`select count(*)::int as count from label_stock`;
    expect(rows[0]?.count).toBe(ALL_LAUNCH_PIECES.filter((piece) => onRack(piece)).length);
    expect(rows[0]?.count).toBe(4);
  });

  it("keeps a piece an earlier run published but never recorded, instead of a second copy", async () => {
    const sql = await getSql();
    const piece = LAUNCH_PIECES[1]!;
    expect((await stockLabel([piece])).made).toEqual([piece.key]);
    // That run stopped after publishing and before writing down which design it made.
    await sql`delete from label_stock where piece_key = ${piece.key}`;
    expect((await stockLabel([piece])).made).toEqual([piece.key]);
    const copies = await sql`select id from designs where user_id = ${LABEL_MAKER.id} and title = ${piece.title}`;
    expect(copies).toHaveLength(1);
    const recorded = await sql<{ design_id: string }>`select design_id from label_stock where piece_key = ${piece.key}`;
    expect(recorded[0]?.design_id).toBe(copies[0]?.id);
  });

  it("stocks nothing under a handle someone else already holds", async () => {
    const sql = await getSql();
    await sql`insert into "user" ("id", "name", "email", "emailVerified") values ('squatter', 'Squatter', 'sq@example.com', true)`;
    await sql`insert into profiles (user_id, handle, display_name, bio) values ('squatter', ${CHEY_MAKER.handle}, 'Not her', '')`;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await stockLabel([CHEY_PIECES[1]!, LAUNCH_PIECES[1]!]);
    expect(result).toEqual({ made: [LAUNCH_PIECES[1]!.key], failed: [CHEY_PIECES[1]!.key] });
    expect(await sql`select id from designs where user_id = 'squatter'`).toEqual([]);
  });

  it("frees a claim left behind by a server that stopped mid-piece", async () => {
    const sql = await getSql();
    await sql`insert into label_stock (piece_key, created_at) values (${CHEY_PIECES[1]!.key}, now() - interval '31 minutes')`;
    await sql`insert into label_stock (piece_key) values (${CHEY_PIECES[2]!.key})`;
    const result = await stockLabel([CHEY_PIECES[1]!, CHEY_PIECES[2]!]);
    expect(result.made).toEqual([CHEY_PIECES[1]!.key]);
  });

  it("prints Chey Society's mark as a picture layer", () => {
    const [front] = CHEY_PIECES[0]!.spots;
    const [mark] = launchLayers(front!);
    expect(mark).toMatchObject({ type: "image", x: 0.7, y: 0.2 });
    expect(mark && "src" in mark ? mark.src : "").toMatch(/^data:image\/png;base64,/);
  });
});
