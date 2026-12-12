import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { saveDesign, publishDesign } from "../studio/designs.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { TEE, seedDesign, seedUser } from "../../test/seed.ts";
import { ensureProfile, toggleFollow } from "./makers.server.ts";
import { paletteOf, rackList, rackPiece, toggleCrown } from "./rack.server.ts";

/** Pin a piece's place in time so "newest first" does not depend on how fast the test ran. */
async function agedMinutes(designId: string, minutes: number): Promise<void> {
  const sql = await getSql();
  await sql`
    update designs set updated_at = now() - (${minutes}::int * interval '1 minute')
    where id = ${designId}
  `;
}

/**
 * `count` published pieces by ada, a second apart (newest first), cloned from one saved
 * piece so the test doesn't draw fifty print files. Returns their ids, newest first.
 */
async function manyPieces(count: number): Promise<string[]> {
  const first = await seedDesign("ada", { published: true });
  const sql = await getSql();
  await sql`
    insert into designs
    select (jsonb_populate_record(
      null::designs,
      to_jsonb(d) || jsonb_build_object(
        'id', d.id || '-' || n, 'slug', d.slug || '-' || n,
        'updated_at', d.updated_at - (n * interval '1 second')
      )
    )).*
    from designs d, generate_series(1, ${count - 1}::int) n
    where d.id = ${first.id}
  `;
  const rows = await sql<{ id: string }>`
    select id from designs where status = 'published' order by updated_at desc, id desc
  `;
  return rows.map((row) => row.id);
}

/**
 * `count` pieces by ada `step` apart, all on one whole second plus 123456 microseconds when
 * the step is zero, so the page key has to split them by id.
 */
async function tiedPieces(count: number, step: string): Promise<string[]> {
  const first = await seedDesign("ada", { published: true });
  const sql = await getSql();
  await sql`
    insert into designs
    select (jsonb_populate_record(null::designs, to_jsonb(d) || jsonb_build_object(
      'id', d.id || '-' || lpad(n::text, 3, '0'), 'slug', d.slug || '-' || n,
      'updated_at', d.updated_at - (n * ${step}::interval)))).*
    from designs d, generate_series(1, ${count - 1}::int) n where d.id = ${first.id}
  `;
  if (step === "0 seconds") {
    await sql`
      update designs
      set updated_at = date_trunc('second', updated_at) + interval '123456 microseconds'
    `;
  }
  return (await sql<{ id: string }>`select id from designs`).map((row) => row.id);
}

/** Every page of the rack, read with the key each page hands back. */
async function walkPieces(sort: "fresh" | "crowned") {
  const all: Awaited<ReturnType<typeof rackList>>["pieces"] = [];
  let after: string | null = null;
  for (let index = 0; index < 10; index += 1) {
    const page: Awaited<ReturnType<typeof rackList>> = await rackList(null, sort, { after });
    all.push(...page.pieces);
    if (!page.more) break;
    after = page.next;
  }
  return all;
}

const walk = async (sort: "fresh" | "crowned") =>
  (await walkPieces(sort)).map((piece) => piece.id);

beforeEach(async () => {
  await truncateAll();
  // Their own emails, so the name is not the mailbox: a mailbox never becomes a handle.
  await seedUser("ada", "a1@example.com");
  await seedUser("bo", "b1@example.com");
  await seedUser("cy", "c1@example.com");
});

describe("the palette of a piece", () => {
  it("is the garment colour, then each distinct text colour in order", () => {
    const layers = JSON.stringify([
      { type: "text", color: "#D6FF3C" },
      { type: "image", src: "x", color: "#123456" },
      { type: "text", color: "#ff2d95" },
      { type: "text", color: "#d6ff3c" },
      { type: "text", color: "#FFF" },
      { type: "text", color: "red" },
      { type: "text" },
    ]);
    expect(paletteOf("#0B0614", layers)).toEqual(["#0b0614", "#d6ff3c", "#ff2d95", "#ffffff"]);
  });

  it("does not repeat the garment colour, and survives layers that do not parse", () => {
    expect(paletteOf("#000000", JSON.stringify([{ type: "text", color: "#000" }]))).toEqual([
      "#000000",
    ]);
    expect(paletteOf("#abcdef", "not json")).toEqual(["#abcdef"]);
    expect(paletteOf("", "{}")).toEqual([]);
  });

  it("comes back on a rack piece from the saved layers", async () => {
    const saved = await saveDesign("ada", {
      title: "Two Tone",
      productId: TEE.productId,
      variantId: TEE.variantId,
      placement: "front",
      layers: [
        {
          id: "a",
          type: "text",
          text: "ONE",
          color: "#d6ff3c",
          x: 0.5,
          y: 0.3,
          scale: 1,
          rotation: 0,
        },
        {
          id: "b",
          type: "text",
          text: "TWO",
          color: "#ff2d95",
          x: 0.5,
          y: 0.6,
          scale: 1,
          rotation: 0,
        },
      ],
      printFile: pngDataUrl(1800, 2400),
      mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    });
    await publishDesign("ada", saved.id);
    const [piece] = (await rackList(null, "fresh")).pieces;
    expect(piece?.palette).toEqual([piece?.colorHex.toLowerCase(), "#d6ff3c", "#ff2d95"]);
    expect(piece?.palette[0]).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("the rack", () => {
  it("never shows a draft", async () => {
    await seedDesign("ada", { title: "Draft" });
    const live = await seedDesign("ada", { title: "Live", published: true });
    for (const sort of ["fresh", "crowned"] as const)
      expect((await rackList("bo", sort)).pieces.map((piece) => piece.id)).toEqual([live.id]);
    await toggleFollow("bo", (await ensureProfile("ada")).handle);
    expect((await rackList("bo", "following")).pieces.map((piece) => piece.id)).toEqual([live.id]);
  });

  it("gives every piece a maker with a page, making the profile if it is missing", async () => {
    await seedDesign("ada", { published: true });
    const sql = await getSql();
    expect(await sql`select user_id from profiles`).toHaveLength(0);
    const [piece] = (await rackList(null, "fresh")).pieces;
    expect(piece).toMatchObject({
      maker: { handle: "ada", name: "ada" },
      crowns: 0,
      crownedByMe: false,
    });
    expect(await sql`select user_id from profiles`).toHaveLength(1);
  });

  it("sorts fresh by newest first", async () => {
    const old = await seedDesign("ada", { title: "Old", published: true });
    const mid = await seedDesign("bo", { title: "Mid", published: true });
    const fresh = await seedDesign("cy", { title: "New", published: true });
    await agedMinutes(old.id, 30);
    await agedMinutes(mid.id, 20);
    await agedMinutes(fresh.id, 10);
    expect((await rackList(null, "fresh")).pieces.map((piece) => piece.title)).toEqual([
      "New",
      "Mid",
      "Old",
    ]);
  });

  it("sorts crowned by most crowns, with ties going to the newest", async () => {
    const old = await seedDesign("ada", { title: "Old", published: true });
    const mid = await seedDesign("bo", { title: "Mid", published: true });
    const fresh = await seedDesign("cy", { title: "New", published: true });
    const plain = await seedDesign("cy", { title: "Plain", published: true });
    await agedMinutes(old.id, 40);
    await agedMinutes(mid.id, 30);
    await agedMinutes(fresh.id, 20);
    await agedMinutes(plain.id, 10);
    await toggleCrown("bo", old.id);
    await toggleCrown("cy", old.id);
    await toggleCrown("ada", mid.id);
    await toggleCrown("ada", fresh.id);
    const crowned = (await rackList("ada", "crowned")).pieces;
    expect(crowned.map((piece) => [piece.title, piece.crowns])).toEqual([
      ["Old", 2],
      ["New", 1],
      ["Mid", 1],
      ["Plain", 0],
    ]);
    expect(crowned.map((piece) => piece.crownedByMe)).toEqual([false, true, true, false]);
  });

  it("shows only makers you follow on the following tab, and nothing signed out", async () => {
    await seedDesign("ada", { title: "Ada Piece", published: true });
    await seedDesign("bo", { title: "Bo Piece", published: true });
    await seedDesign("cy", { title: "Cy Piece", published: true });
    await toggleFollow("cy", (await ensureProfile("ada")).handle);
    expect((await rackList("cy", "following")).pieces.map((piece) => piece.title)).toEqual(["Ada Piece"]);
    expect((await rackList("ada", "following")).pieces).toEqual([]);
    expect(await rackList(null, "following")).toEqual({ pieces: [], more: false, next: null });
  });

  it("comes 48 to a page, and the next page carries on with no piece twice", async () => {
    const ids = await manyPieces(50);
    for (const sort of ["fresh", "crowned"] as const) {
      const first = await rackList(null, sort);
      expect(first.pieces).toHaveLength(48);
      expect(first.more).toBe(true);
      expect(first.next).toEqual(expect.any(String));
      const byOffset = await rackList(null, sort, { offset: 48 });
      expect(byOffset.pieces).toHaveLength(2);
      expect(byOffset.more).toBe(false);
      expect(byOffset.next).toBeNull();
      const byKey = await rackList(null, sort, { after: first.next });
      expect(byKey.pieces.map((piece) => piece.id)).toEqual(byOffset.pieces.map((piece) => piece.id));
      const seen = [...first.pieces, ...byKey.pieces].map((piece) => piece.id);
      expect(new Set(seen).size).toBe(50);
      expect(new Set(seen)).toEqual(new Set(ids));
    }
  });

  it("keeps its place when pieces are published or taken down between pages", async () => {
    const ids = await manyPieces(50);
    const first = await rackList(null, "fresh");
    const shown = first.pieces.map((piece) => piece.id);
    const sql = await getSql();
    // Two new pieces go up, and one piece on the first page and one not yet seen come down.
    await seedDesign("bo", { title: "Fresh One", published: true });
    await seedDesign("cy", { title: "Fresh Two", published: true });
    const unseen = ids.filter((id) => !shown.includes(id));
    await sql`update designs set status = 'draft' where id = ${shown[3]!} or id = ${unseen[0]!}`;
    const second = await rackList(null, "fresh", { after: first.next });
    expect(second.pieces.map((piece) => piece.id)).toEqual([unseen[1]]);
    expect(second.pieces.some((piece) => shown.includes(piece.id))).toBe(false);
  });

  it("orders crowned pages by crowns, then newest, then id, across the page edge", async () => {
    const ids = await manyPieces(50);
    // Crown the oldest piece so it leads the crowned rack; everything else ties at none.
    const oldest = ids.at(-1)!;
    await toggleCrown("bo", oldest);
    const first = await rackList(null, "crowned");
    expect(first.pieces[0]?.id).toBe(oldest);
    const second = await rackList(null, "crowned", { after: first.next });
    const all = [...first.pieces, ...second.pieces].map((piece) => piece.id);
    expect(all).toHaveLength(50);
    expect(new Set(all).size).toBe(50);
  });

  it("reads the label's stock on the first page only", async () => {
    const stock = await import("../label/stock.server.ts");
    const spy = vi.spyOn(stock, "ensureLabelStock").mockResolvedValue(undefined as never);
    try {
      await rackList(null, "fresh", { offset: 48 });
      await rackList(null, "fresh", { after: "0.1.x" });
      expect(spy).not.toHaveBeenCalled();
      await rackList(null, "fresh");
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("refuses a page key it did not hand out, never with a database error", async () => {
    await manyPieces(3);
    for (const key of [
      "drop table",
      "0.99999999999999999999.abc",
      "0.9000000000000000000.abc",
      "9999999999999.1.abc",
      "0.1.a'b",
    ]) {
      await expect(rackList(null, "fresh", { after: key })).rejects.toThrow(
        "That page of pieces did not load.",
      );
    }
    // The longest numbers a key may carry still read, and land past every piece.
    for (const key of ["999999999999.9999999999999999.abc", "0.-9999999999999999.abc"]) {
      const page = await rackList(null, "crowned", { after: key });
      expect(page.more).toBe(false);
    }
  });

  it("walks every page with no piece skipped or twice when pieces share a time", async () => {
    // Real rows share updated_at to the microsecond (one publish batch): only the id splits them.
    for (const step of ["0 seconds", "1 microsecond", "7 microseconds"]) {
      await truncateAll();
      await seedUser("ada", "a1@example.com");
      await seedUser("bo", "b1@example.com");
      await seedUser("cy", "c1@example.com");
      const ids = await tiedPieces(130, step);
      for (const sort of ["fresh", "crowned"] as const) {
        const seen = await walk(sort);
        expect(seen).toHaveLength(130);
        expect(new Set(seen)).toEqual(new Set(ids));
      }
    }
  });

  it("walks the crowned rack across mixed crown counts that tie, all at one time", async () => {
    const ids = await tiedPieces(100, "0 seconds");
    for (const id of ids.slice(0, 60)) await toggleCrown("bo", id);
    for (const id of ids.slice(30, 50)) await toggleCrown("cy", id);
    const seen = await walk("crowned");
    expect(seen).toHaveLength(100);
    expect(new Set(seen).size).toBe(100);
    // Two crowns first, then one, then none.
    const counts = new Map((await walkPieces("crowned")).map((piece) => [piece.id, piece.crowns]));
    const order = seen.map((id) => counts.get(id) ?? -1);
    expect(order).toEqual([...order].sort((left, right) => right - left));
  });

  it("links each picture by its own address and never reads the picture itself", async () => {
    const drawn = await seedDesign("ada", { title: "Drawn", published: true });
    const linked = await seedDesign("ada", { title: "Linked", published: true });
    const sql = await getSql();
    const huge = `data:image/png;base64,${"A".repeat(400_000)}`;
    await sql`update designs set mockup_url = ${huge} where id = ${drawn.id}`;
    await sql`update designs set mockup_url = 'https://files.cdn.printful.com/m.png' where id = ${linked.id}`;
    // Every row the database hands back, so the test sees what the query itself carried.
    const db = await import("../db.ts");
    const real = await db.getSql();
    const carried: unknown[] = [];
    const watched = Object.assign(
      async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const rows = await real(strings, ...values);
        carried.push(...rows);
        return rows;
      },
      { query: real.query },
    ) as typeof real;
    const spy = vi.spyOn(db, "getSql").mockResolvedValue(watched);
    let page: Awaited<ReturnType<typeof rackList>>;
    try {
      page = await rackList(null, "fresh");
    } finally {
      spy.mockRestore();
    }
    expect(carried.length).toBeGreaterThan(0);
    expect(JSON.stringify(carried)).not.toContain("AAAAAAAAAAAAAAAA");
    const byId = new Map(page.pieces.map((piece) => [piece.id, piece.mockupUrl]));
    expect(byId.get(drawn.id)).toMatch(new RegExp(`^/api/pieces/${drawn.id}/picture\\?v=\\d+$`));
    expect(byId.get(linked.id)).toBe("https://files.cdn.printful.com/m.png");
    const json = JSON.stringify(page);
    expect(json).not.toContain("AAAAAAAAAAAAAAAA");
    expect(json.length).toBeLessThan(20_000);
    // The single piece still carries the whole picture, for try-on.
    expect((await rackPiece(null, drawn.slug)).mockupUrl).toBe(huge);
  });
});

describe("a crown", () => {
  it("flips on and off and counts", async () => {
    const piece = await seedDesign("ada", { published: true });
    expect(await toggleCrown("bo", piece.id)).toEqual({ crowned: true, crowns: 1 });
    expect(await toggleCrown("cy", piece.id)).toEqual({ crowned: true, crowns: 2 });
    expect(await toggleCrown("bo", piece.id)).toEqual({ crowned: false, crowns: 1 });
  });

  it("lands on the asked state however often it is sent", async () => {
    const piece = await seedDesign("ada", { published: true });
    await toggleCrown("bo", piece.id, true);
    await toggleCrown("bo", piece.id, true);
    expect(await toggleCrown("bo", piece.id, true)).toEqual({ crowned: true, crowns: 1 });
    await toggleCrown("bo", piece.id, false);
    expect(await toggleCrown("bo", piece.id, false)).toEqual({ crowned: false, crowns: 0 });
    const sql = await getSql();
    expect(await sql`select user_id from crowns`).toHaveLength(0);
  });

  it("cannot go on a draft or on a piece that does not exist", async () => {
    const draft = await seedDesign("ada", { title: "Draft" });
    await expect(toggleCrown("bo", draft.id)).rejects.toThrow("That piece is not on the rack.");
    await expect(toggleCrown("ada", draft.id, true)).rejects.toThrow(
      "That piece is not on the rack.",
    );
    await expect(toggleCrown("bo", "nope")).rejects.toThrow("That piece is not on the rack.");
    const sql = await getSql();
    expect(await sql`select user_id from crowns`).toHaveLength(0);
  });
});

describe("one piece on the rack", () => {
  it("has the sizes to sell it, its maker, its crowns and its palette", async () => {
    const piece = await seedDesign("ada", { title: "Crown Tee", published: true });
    await toggleCrown("bo", piece.id);
    const seen = await rackPiece("bo", piece.slug);
    expect(seen).toMatchObject({
      id: piece.id,
      title: "Crown Tee",
      maker: { handle: "ada", name: "ada" },
      crowns: 1,
      crownedByMe: true,
    });
    expect(seen.sizes.some((size) => size.variantId === TEE.variantId)).toBe(true);
    expect(seen.palette[0]).toBe(seen.colorHex.toLowerCase());
    expect((await rackPiece(null, piece.slug)).crownedByMe).toBe(false);
  });

  it("is missing for a draft or an unknown slug", async () => {
    const draft = await seedDesign("ada", { title: "Draft" });
    await expect(rackPiece(null, draft.slug)).rejects.toThrow("That piece is not on the rack.");
    await expect(rackPiece(null, "nope")).rejects.toThrow("That piece is not on the rack.");
  });
});
