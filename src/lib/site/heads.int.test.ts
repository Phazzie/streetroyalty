import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign, seedUser } from "../../test/seed.ts";
import { unpublishDesign } from "../studio/designs.server.ts";
import { makerHeadFor, pieceHeadFor } from "./heads.server.ts";

async function maker(id: string, handle: string, bio = ""): Promise<void> {
  await seedUser(id);
  const sql = await getSql();
  await sql`
    insert into profiles (user_id, handle, display_name, bio)
    values (${id}, ${handle}, ${`Maker ${id}`}, ${bio})
    on conflict (user_id) do update set handle = excluded.handle, bio = excluded.bio
  `;
}

async function slugOf(id: string): Promise<string> {
  const sql = await getSql();
  const rows = await sql<{ slug: string }>`select slug from designs where id = ${id}`;
  return rows[0]!.slug;
}

beforeEach(async () => {
  await truncateAll();
});

describe("pieceHeadFor", () => {
  it("names a published piece and its maker", async () => {
    await maker("a", "ada");
    const piece = await seedDesign("a", { title: "Night Bus", published: true });
    const head = await pieceHeadFor(await slugOf(piece.id));
    expect(head).toMatchObject({ title: "Night Bus", makerName: "Maker a", makerHandle: "ada" });
    expect(head?.productName).toBeTruthy();
    expect(head?.colorName).toBeTruthy();
    expect(head?.retailCents).toBeGreaterThan(0);
  });

  it("is null for a draft, a piece taken down and a slug nobody has", async () => {
    await maker("a", "ada");
    const draft = await seedDesign("a", { title: "Draft" });
    const gone = await seedDesign("a", { title: "Gone", published: true });
    await unpublishDesign("a", gone.id);
    expect(await pieceHeadFor(await slugOf(draft.id))).toBeNull();
    expect(await pieceHeadFor(await slugOf(gone.id))).toBeNull();
    expect(await pieceHeadFor("nope-123")).toBeNull();
    expect(await pieceHeadFor("")).toBeNull();
  });
});

describe("makerHeadFor", () => {
  it("finds a maker by handle, however it is typed", async () => {
    await maker("a", "ada", "From the Bronx.");
    const head = { name: "Maker a", handle: "ada", bio: "From the Bronx." };
    expect(await makerHeadFor("ada")).toEqual(head);
    expect(await makerHeadFor("@ADA")).toEqual(head);
  });

  it("is null for a handle nobody has", async () => {
    expect(await makerHeadFor("nobody-here-zz")).toBeNull();
    expect(await makerHeadFor("")).toBeNull();
  });

  it("leads a held old handle to the maker's handle today", async () => {
    await maker("a", "ada_k");
    const sql = await getSql();
    await sql`
      insert into handle_holds (handle, user_id, held_until)
      values ('ada', 'a', now() + interval '90 days')
    `;
    expect(await makerHeadFor("ada")).toEqual({ moved: "ada_k" });
  });
  it("is null, so a 404 and not a 301, once the hold has run out", async () => {
    await maker("a", "ada_k");
    const sql = await getSql();
    await sql`
      insert into handle_holds (handle, user_id, held_until)
      values ('ada', 'a', now() - interval '1 second')
    `;
    expect(await makerHeadFor("ada")).toBeNull();
  });

  it("is null once a kept-for-good hold is past the 90 days it still leads", async () => {
    await maker("a", "ada_k");
    const sql = await getSql();
    await sql`
      insert into handle_holds (handle, user_id, held_until, created_at)
      values ('ada', 'a', 'infinity', now() - interval '91 days')
    `;
    expect(await makerHeadFor("ada")).toBeNull();
  });
});
