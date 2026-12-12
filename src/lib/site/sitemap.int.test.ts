import { Window } from "happy-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign, seedUser } from "../../test/seed.ts";
import { sitemapXml } from "./crawl.ts";
import { sitemapData } from "./sitemap.server.ts";

async function maker(id: string, handle: string): Promise<void> {
  await seedUser(id);
  const sql = await getSql();
  await sql`insert into profiles (user_id, handle, display_name) values (${id}, ${handle}, ${`Maker ${id}`})`;
}

async function slugOf(id: string): Promise<string> {
  const sql = await getSql();
  const rows = await sql<{ slug: string }>`select slug from designs where id = ${id}`;
  return rows[0]!.slug;
}

beforeEach(async () => {
  await truncateAll();
});

describe("the sitemap", () => {
  it("lists published pieces and their makers, never a draft", async () => {
    await maker("a", "ada");
    await maker("b", "bo");
    const live = await seedDesign("a", { title: "Live", published: true });
    const draft = await seedDesign("b", { title: "Draft" });
    const xml = sitemapXml("https://cheysociety.com", await sitemapData());

    const doc = new new Window().DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const locs = [...doc.getElementsByTagName("loc")].map((node) => node.textContent);
    expect(locs).toContain(`https://cheysociety.com/rack/${await slugOf(live.id)}`);
    expect(locs).toContain("https://cheysociety.com/m/ada");
    expect(locs).not.toContain(`https://cheysociety.com/rack/${await slugOf(draft.id)}`);
    expect(locs).not.toContain("https://cheysociety.com/m/bo");
  });

  it("escapes a slug that holds an ampersand", async () => {
    await maker("a", "ada");
    const piece = await seedDesign("a", { title: "Salt", published: true });
    const sql = await getSql();
    await sql`update designs set slug = 'salt&pepper' where id = ${piece.id}`;
    const xml = sitemapXml("https://cheysociety.com", await sitemapData());
    expect(xml).toContain("<loc>https://cheysociety.com/rack/salt&amp;pepper</loc>");
  });
});
