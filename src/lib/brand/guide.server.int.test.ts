import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign, seedUser } from "../../test/seed.ts";
import { CHEY_MAKER } from "../label/launch.ts";
import { ensureProfile } from "../social/makers.server.ts";
import { saveKit } from "../stores/my-store.server.ts";
import { brandChoices } from "./brand-choices.server.ts";
import { brandGuideFor } from "./guide.server.ts";
import type { GuideData } from "./guide.ts";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function maker(id: string, handle: string): Promise<void> {
  await seedUser(id);
  const sql = await getSql();
  await sql`
    insert into profiles (user_id, handle, display_name, bio)
    values (${id}, ${handle}, ${`Maker ${id}`}, '')
    on conflict (user_id) do update set handle = excluded.handle
  `;
}

async function guideAt(handle: string): Promise<GuideData> {
  const read = await brandGuideFor(handle);
  if (!read || "moved" in read || "closed" in read) throw new Error(`No guide at ${handle}`);
  return read;
}

beforeEach(async () => {
  await truncateAll();
});

describe("brandGuideFor", () => {
  it("draws a designer's filled-in brand sheet, and nothing private", async () => {
    await maker("ada", "ada");
    await seedDesign("ada", { published: true });
    const { choices } = await brandChoices();
    const [blankA, blankB] = choices.garments;
    const [inkA, inkB] = choices.inks.filter((ink) => ink.name === "Gold" || ink.name === "Cream");
    await saveKit("ada", {
      look: { ground: "bone", accent: "#c40f27", font: "narrow", logo: LOGO },
      kit: {
        extra: [inkA.hex, inkB.hex],
        garmentColors: [blankB.code, blankA.code],
        tagline: "Loud colours, quiet hands.",
        avoidWords: ["rivalbrand"],
        markSpots: ["back"],
        typeBody: "serif",
      },
    });

    const guide = await guideAt("@ADA");
    expect(guide).toMatchObject({
      name: "Maker ada",
      handle: "ada",
      // Never the logo's data URL: the mark route serves it.
      mark: "/api/marks/ada",
      tagline: "Loud colours, quiet hands.",
      face: { display: "narrow", body: "serif" },
      garments: [
        { name: blankB.name, hex: blankB.hex },
        { name: blankA.name, hex: blankA.hex },
      ],
    });
    expect(guide.colours.map(({ role, name }) => [role, name])).toEqual([
      ["Ground", "Bone"],
      ["Ink", "Black"],
      ["Accent", "Accent"],
      ["Also prints in", inkA.name],
      ["Also prints in", inkB.name],
    ]);
    expect(guide.markCard).toEqual({ name: "Bone", hex: guide.colours[0].hex });
    expect(guide.spots).toEqual([{ title: "Back", loud: true }]);
    expect(guide.pieceCount).toBe(1);
    expect(guide.pieces).toHaveLength(1);
    expect(guide.pieces[0]).toMatchObject({
      title: "Crown Tee",
      product: expect.any(String),
      colour: expect.any(String),
      spot: "Front",
    });
    expect(guide.pieces[0]?.slug).toBeTruthy();
    expect(guide.pieces[0]?.picture).toMatch(/^\/api\/pieces\//);
    expect(guide.pieces[0]).not.toHaveProperty("id");

    const json = JSON.stringify(guide);
    for (const secret of ["rivalbrand", "avoidWords", "user_id", "makerId", "data:"]) {
      expect(json).not.toContain(secret);
    }
  });

  it("lists published pieces newest first and never a draft", async () => {
    await maker("ada", "ada");
    const older = await seedDesign("ada", { title: "Older", published: true });
    await seedDesign("ada", { title: "Still a draft" });
    const newer = await seedDesign("ada", { title: "Newer", published: true });
    const sql = await getSql();
    await sql`update designs set updated_at = now() - interval '2 days' where id = ${older.id}`;
    await sql`update designs set updated_at = now() where id = ${newer.id}`;

    const guide = await guideAt("ada");
    expect(guide.pieces.map((piece) => piece.title)).toEqual(["Newer", "Older"]);
    expect(guide.pieceCount).toBe(2);
    expect(JSON.stringify(guide.pieces)).not.toContain("Still a draft");
  });

  it("is closed for a maker with nothing on the rack, and for a draft", async () => {
    await maker("bo", "bo");
    expect(await brandGuideFor("bo")).toEqual({ closed: true, handle: "bo" });
    await seedDesign("bo");
    expect(await brandGuideFor("bo")).toEqual({ closed: true, handle: "bo" });
  });

  it("opens a store with no store row on the default kit once a piece is out", async () => {
    await maker("cy", "cy");
    await seedDesign("cy", { published: true });
    const guide = await guideAt("cy");
    expect(guide.colours.slice(0, 3).map(({ name }) => name)).toEqual([
      "Night",
      "Bone",
      "House red",
    ]);
    expect(guide.garments).toEqual([]);
  });

  it("gives Chey her guide from her kit with no store row and no pieces yet", async () => {
    const stock = await import("../label/stock.server.ts");
    const spy = vi.spyOn(stock, "ensureLabelStock").mockResolvedValue(undefined as never);
    try {
      await maker(CHEY_MAKER.id, CHEY_MAKER.handle);
      const guide = await guideAt(CHEY_MAKER.handle);
      expect(guide).toMatchObject({
        name: "Chey Society",
        handle: "cheysociety",
        mark: "/chey/chy-eye.svg",
        markCard: { name: "Wine", hex: "#4a0d1a" },
        face: { display: "loud", body: "serif", accentText: "#ff3b4f" },
        tagline: CHEY_MAKER.bio,
      });
      expect(guide.colours.map(({ name }) => name)).toEqual([
        "Night",
        "Bone",
        "House red",
        "House red as type",
        "Wine",
        "Fill red",
        "Red on paper",
      ]);
      expect(guide.spots).toEqual([]);
      expect(guide.pieces.every((piece) => piece.slug && piece.title)).toBe(true);
      const sql = await getSql();
      const stores = await sql`select id from stores where owner_id = ${CHEY_MAKER.id}`;
      expect(stores).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("leads a held old handle to the maker's handle today", async () => {
    await maker("ada", "ada_k");
    const sql = await getSql();
    await sql`
      insert into handle_holds (handle, user_id, held_until)
      values ('ada', 'ada', now() + interval '90 days')
    `;
    expect(await brandGuideFor("ada")).toEqual({ moved: "ada_k" });
  });

  it("is null for a handle nobody has, and throws when the read itself fails", async () => {
    expect(await brandGuideFor("nobody-here-zz")).toBeNull();
    expect(await brandGuideFor("")).toBeNull();
    const makers = await import("../social/makers.server.ts");
    const spy = vi.spyOn(makers, "makerPage").mockRejectedValue(new Error("database down"));
    try {
      await expect(brandGuideFor("ada")).rejects.toThrow("database down");
    } finally {
      spy.mockRestore();
    }
  });

  it("reads a profile made on first need like any other", async () => {
    await seedUser("dee");
    const profile = await ensureProfile("dee");
    await seedDesign("dee", { published: true });
    expect((await guideAt(profile.handle)).handle).toBe(profile.handle);
  });
});
