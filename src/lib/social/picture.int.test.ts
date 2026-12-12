import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: null as string | null, asked: 0 }));
vi.mock("../auth/verify.server.ts", () => ({
  getSessionUser: async () => {
    session.asked += 1;
    return session.userId ? { id: session.userId, email: null } : null;
  },
}));

const { getSql } = await import("../db.ts");
const { SECURITY_ROUTE_RULES } = await import("../site/security-headers.ts");
const { Route } = await import("@/routes/api/pieces/$id.picture.ts");
const { truncateAll } = await import("../../test/db.ts");
const { pngDataUrl } = await import("../../test/png.ts");
const { seedDesign, seedUser } = await import("../../test/seed.ts");

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;

const get = (id: string) => {
  const handlers = (Route as unknown as { options: { server: { handlers: { GET: Handler } } } })
    .options.server.handlers;
  return handlers.GET({
    request: new Request(`https://streetroyalty.test/api/pieces/${id}/picture?v=1`),
    params: { id },
  });
};

async function setMockup(id: string, mockup: string | null) {
  const sql = await getSql();
  await sql`update designs set mockup_url = ${mockup} where id = ${id}`;
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
  session.userId = null;
  session.asked = 0;
});

describe("GET /api/pieces/<id>/picture", () => {
  it("answers a published piece's SVG with its bytes, the hour cache, nosniff and the SVG lockdown", async () => {
    const piece = await seedDesign("ada", { published: true });
    const answer = await get(piece.id);
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("<svg/>");
    expect(answer.headers.get("content-type")).toBe("image/svg+xml");
    expect(answer.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600");
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; frame-ancestors 'self' https://grok.com https://*.grok.com",
    );
    // The guard that survives the built server's route rules: never shown as a page.
    expect(answer.headers.get("content-disposition")).toBe('attachment; filename="picture.svg"');
    // A published picture never reads the session.
    expect(session.asked).toBe(0);
  });

  it("answers a published PNG as a PNG, byte for byte, with no SVG policy", async () => {
    const piece = await seedDesign("ada", { published: true });
    const png = pngDataUrl(4, 4);
    await setMockup(piece.id, png);
    const answer = await get(piece.id);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("image/png");
    expect(answer.headers.get("content-security-policy")).toBeNull();
    const bytes = Buffer.from(await answer.arrayBuffer());
    expect(bytes.equals(Buffer.from(png.split(",")[1]!, "base64"))).toBe(true);
  });

  it("shows a draft to its signed-in owner only, kept out of every cache", async () => {
    const draft = await seedDesign("ada");
    expect((await get(draft.id)).status).toBe(404);

    session.userId = "bo";
    expect((await get(draft.id)).status).toBe(404);

    session.userId = "ada";
    const own = await get(draft.id);
    expect(own.status).toBe(200);
    expect(own.headers.get("cache-control")).toBe("private, no-store");
    expect(own.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("drops a piece taken off the rack for everyone but its owner", async () => {
    const piece = await seedDesign("ada", { published: true });
    const sql = await getSql();
    await sql`update designs set status = 'draft' where id = ${piece.id}`;
    session.userId = "bo";
    expect((await get(piece.id)).status).toBe(404);
  });

  it("answers 404, never 500, for a missing id, a bad id, an https link and a malformed picture", async () => {
    const piece = await seedDesign("ada", { published: true });
    expect((await get("6f1c2c1e-6a43-4c55-9a0e-7f9a1b2c3d4e")).status).toBe(404);
    expect((await get("../../etc/passwd")).status).toBe(404);
    expect((await get("x".repeat(500))).status).toBe(404);

    await setMockup(piece.id, "https://files.cdn.printful.com/mockup.png");
    expect((await get(piece.id)).status).toBe(404);

    await setMockup(piece.id, "data:image/png;base64,***not base64***");
    expect((await get(piece.id)).status).toBe(404);

    await setMockup(piece.id, "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==");
    expect((await get(piece.id)).status).toBe(404);

    await setMockup(piece.id, null);
    const none = await get(piece.id);
    expect(none.status).toBe(404);
    expect(none.headers.get("cache-control")).toBe("no-store");
  });

  it("gets the site's safety headers from the route rules, and no cache rule of theirs", () => {
    const matches = (pattern: string, path: string) =>
      new RegExp(`^${pattern.replace(/\*\*/g, ".*")}$`).test(path);
    const rules = Object.entries(SECURITY_ROUTE_RULES).filter(([pattern]) =>
      matches(pattern, "/api/pieces/abc/picture"),
    );
    expect(rules.map(([pattern]) => pattern)).toEqual(["/**"]);
    expect(Object.keys(rules[0]![1].headers)).toContain("X-Content-Type-Options");
  });
});
