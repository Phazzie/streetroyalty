import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The session as the request carries it: `cookie: session=<user>` or `Authorization: Bearer
 * <user>`. Every read is counted, so a test can prove a published picture never asks.
 */
const session = vi.hoisted(() => ({ asked: 0, broken: false }));
vi.mock("../auth/verify.server.ts", async () => {
  const { getRequest } = await import("@tanstack/react-start/server");
  return {
    getSessionUser: async () => {
      session.asked += 1;
      if (session.broken) throw new Error("auth database down");
      const headers = getRequest().headers;
      const cookie = /(?:^|;\s*)session=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1];
      const bearer = /^Bearer (.+)$/.exec(headers.get("authorization") ?? "")?.[1];
      const id = cookie ?? bearer;
      return id ? { id, email: null } : null;
    },
  };
});

const { getSql } = await import("../db.ts");
const { SECURITY_ROUTE_RULES } = await import("../site/security-headers.ts");
const { Route } = await import("@/routes/api/pieces/$id.picture.ts");
const { listDesigns, publishDesign } = await import("../studio/designs.server.ts");
const { truncateAll } = await import("../../test/db.ts");
const { pngDataUrl } = await import("../../test/png.ts");
const { setRequest } = await import("../../test/request.ts");
const { seedDesign, seedUser } = await import("../../test/seed.ts");

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;

/** The route's GET, for this request: the same one getRequest() hands the session reader. */
const get = (id: string, headers: Record<string, string> = {}, query = "?v=1") => {
  const handlers = (Route as unknown as { options: { server: { handlers: { GET: Handler } } } })
    .options.server.handlers;
  const request = setRequest({ url: `https://streetroyalty.test/api/pieces/${id}/picture${query}`, headers });
  return handlers.GET({ request, params: { id } });
};

const as = (user: string, extra: Record<string, string> = {}) => ({ cookie: `theme=dark; session=${user}`, ...extra });

const MISSING = "6f1c2c1e-6a43-4c55-9a0e-7f9a1b2c3d4e";
const BOSS_EMAIL = "boss@example.com";

async function setMockup(id: string, mockup: string | null) {
  const sql = await getSql();
  await sql`update designs set mockup_url = ${mockup} where id = ${id}`;
}

/** Every query the database runs while `run` does, by its text. */
async function queriesDuring(run: () => Promise<unknown>): Promise<string[]> {
  await getSql();
  const pg = await (globalThis as { __pgliteInstance__?: Promise<{ query: (...args: unknown[]) => unknown }> })
    .__pgliteInstance__;
  if (!pg) throw new Error("These checks read PGlite's queries.");
  const spy = vi.spyOn(pg, "query");
  try {
    await run();
    return spy.mock.calls.map((call) => String(call[0]));
  } finally {
    spy.mockRestore();
  }
}

/** A query that hands back a picture itself. */
const readsPicture = (text: string) => /select\s+mockup_url\s+from designs/i.test(text);

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
  await seedUser("boss", BOSS_EMAIL);
  process.env.STUDIO_ADMIN_EMAILS = BOSS_EMAIL;
  session.asked = 0;
  session.broken = false;
});

describe("GET /api/pieces/<id>/picture", () => {
  it("answers a published piece's SVG with its bytes, the hour cache, nosniff and the SVG lockdown", async () => {
    const piece = await seedDesign("ada", { published: true });
    const answer = await get(piece.id);
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("<svg/>");
    expect(answer.headers.get("content-type")).toBe("image/svg+xml");
    expect(answer.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=3600");
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; frame-ancestors 'self' https://grok.com https://*.grok.com",
    );
    // The guard that survives the built server's route rules: never shown as a page.
    expect(answer.headers.get("content-disposition")).toBe('attachment; filename="picture.svg"');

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

  it("answers a published picture publicly without reading the session, even with a cookie", async () => {
    const piece = await seedDesign("ada", { published: true });
    const cases: Record<string, string>[] = [{}, as("ada"), as("bo"), { authorization: "Bearer ada" }];
    for (const headers of cases) {
      const answer = await get(piece.id, headers);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=3600");
    }
    expect(session.asked).toBe(0);
  });

  it("answers a signed-out visitor's draft request with the plain 404, and never reads the session", async () => {
    const draft = await seedDesign("ada");
    const answer = await get(draft.id);
    expect(answer.status).toBe(404);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.text()).toBe(await (await get(MISSING)).text());
    // A header that isn't a cookie or Authorization (the gate's, say) doesn't count either.
    expect((await get(draft.id, { "x-grok-identity": "ada" })).status).toBe(404);
    expect(session.asked).toBe(0);
  });

  it("shows the owner their draft, privately, by cookie or by bearer token", async () => {
    const draft = await seedDesign("ada");
    const png = pngDataUrl(3, 3);
    await setMockup(draft.id, png);
    for (const headers of [as("ada"), { authorization: "Bearer ada" }, as("ada", { "sec-fetch-site": "same-origin" })]) {
      const answer = await get(draft.id, headers);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("cache-control")).toBe("private, max-age=300");
      expect(answer.headers.get("content-type")).toBe("image/png");
      expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
      expect(Buffer.from(await answer.arrayBuffer()).equals(Buffer.from(png.split(",")[1]!, "base64"))).toBe(true);
    }
  });

  it("keeps the SVG lockdown on an owner's private draft", async () => {
    const draft = await seedDesign("ada");
    const answer = await get(draft.id, as("ada"));
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("private, max-age=300");
    expect(answer.headers.get("content-disposition")).toBe('attachment; filename="picture.svg"');
    expect(answer.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("answers another signed-in person, or a session that doesn't read, with the plain 404", async () => {
    const draft = await seedDesign("ada");
    const missing = await (await get(MISSING)).text();
    for (const headers of [as("bo"), { authorization: "Bearer bo" }, { cookie: "theme=dark" }]) {
      const answer = await get(draft.id, headers);
      expect(answer.status).toBe(404);
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(await answer.text()).toBe(missing);
    }
  });

  it("trusts the session and not the address: a user named in the query is ignored", async () => {
    const draft = await seedDesign("ada");
    expect((await get(draft.id, as("bo"), "?v=1&user=ada&userId=ada&owner=ada")).status).toBe(404);
    expect((await get(draft.id, {}, "?v=1&session=ada")).status).toBe(404);
  });

  it.each([
    ["an <img> on a sibling app", { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" }],
    ["a fetch from a sibling app", { "sec-fetch-site": "same-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }],
    ["an <img> on another site", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" }],
  ])("refuses the owner's own cookie on %s before reading the session", async (_what, fetchHeaders) => {
    const draft = await seedDesign("ada");
    const answer = await get(draft.id, as("ada", fetchHeaders));
    expect(answer.status).toBe(404);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("access-control-allow-origin")).toBeNull();
    expect(session.asked).toBe(0);
    // A published picture is public anyway, wherever it is asked from.
    const piece = await seedDesign("ada", { published: true });
    expect((await get(piece.id, as("ada", fetchHeaders))).status).toBe(200);
  });

  it("shows an admin any piece privately: a draft, and one taken off the rack", async () => {
    const draft = await seedDesign("ada");
    const taken = await seedDesign("bo", { published: true });
    const sql = await getSql();
    await sql`update designs set status = 'draft', updated_at = now() where id = ${taken.id}`;
    for (const id of [draft.id, taken.id]) {
      const answer = await get(id, as("boss"));
      expect(answer.status).toBe(200);
      expect(answer.headers.get("cache-control")).toBe("private, max-age=300");
    }
    // Only while the email is on the list.
    delete process.env.STUDIO_ADMIN_EMAILS;
    expect((await get(draft.id, as("boss"))).status).toBe(404);
  });

  it("doesn't count an admin whose email isn't proven", async () => {
    const draft = await seedDesign("ada");
    const sql = await getSql();
    await sql`update "user" set "emailVerified" = false, "createdAt" = now() where id = 'boss'`;
    expect((await get(draft.id, as("boss"))).status).toBe(404);
  });

  it("reads a draft's picture only once the viewer is proven its owner or an admin", async () => {
    const draft = await seedDesign("ada");
    // Someone else: the published read finds nothing, the owner read is scoped to them, and
    // nothing reads the picture unscoped.
    const stranger = await queriesDuring(() => get(draft.id, as("bo")));
    const strangerReads = stranger.filter(readsPicture);
    expect(strangerReads).toHaveLength(2);
    expect(strangerReads[0]).toMatch(/status = 'published'/);
    expect(strangerReads[1]).toMatch(/user_id = \$2/);
    // Signed out: only the published read.
    const visitor = (await queriesDuring(() => get(draft.id))).filter(readsPicture);
    expect(visitor).toHaveLength(1);
    expect(visitor[0]).toMatch(/status = 'published'/);
    // An admin: the unscoped read comes after the admin check reads their account.
    const admin = await queriesDuring(() => get(draft.id, as("boss")));
    const check = admin.findIndex((text) => /from "user"/.test(text));
    const unscoped = admin.findIndex((text) => readsPicture(text) && !/status = 'published'|user_id = /.test(text));
    expect(check).toBeGreaterThanOrEqual(0);
    expect(unscoped).toBeGreaterThan(check);
  });

  it("moves a piece from private to public with its address: the owner's draft, then the published piece", async () => {
    await seedDesign("ada");
    const [draft] = await listDesigns("ada");
    const draftAddress = draft!.mockupUrl!;
    expect(draftAddress).toMatch(new RegExp(`^/api/pieces/${draft!.id}/picture\\?v=\\d+$`));
    const query = draftAddress.slice(draftAddress.indexOf("?"));

    const owner = await get(draft!.id, as("ada"), query);
    expect(owner.status).toBe(200);
    expect(owner.headers.get("cache-control")).toBe("private, max-age=300");
    const visitor = await get(draft!.id, {}, query);
    expect(visitor.status).toBe(404);
    expect(visitor.headers.get("cache-control")).toBe("no-store");

    await publishDesign("ada", draft!.id);
    const [published] = await listDesigns("ada");
    const publicAddress = published!.mockupUrl!;
    expect(publicAddress).not.toBe(draftAddress);
    session.asked = 0;
    const open = await get(draft!.id, {}, publicAddress.slice(publicAddress.indexOf("?")));
    expect(open.status).toBe(200);
    expect(open.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=3600");
    expect(session.asked).toBe(0);
  });

  it("answers the plain 404, never a 500, when the session can't be read or the draft's picture doesn't", async () => {
    const draft = await seedDesign("ada");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    session.broken = true;
    const broken = await get(draft.id, as("ada"));
    expect(broken.status).toBe(404);
    expect(broken.headers.get("cache-control")).toBe("no-store");
    expect(JSON.stringify(errors.mock.calls)).toContain("auth database down");
    session.broken = false;
    for (const mockup of ["https://files.cdn.printful.com/mockup.png", "data:image/png;base64,***", null]) {
      await setMockup(draft.id, mockup);
      expect((await get(draft.id, as("ada"))).status).toBe(404);
    }
  });

  it("drops a piece taken off the rack for everyone but its owner", async () => {
    const piece = await seedDesign("ada", { published: true });
    expect((await get(piece.id)).status).toBe(200);
    const sql = await getSql();
    await sql`update designs set status = 'draft' where id = ${piece.id}`;
    expect((await get(piece.id)).status).toBe(404);
    expect((await get(piece.id, as("bo"))).status).toBe(404);
    expect((await get(piece.id, as("ada"))).headers.get("cache-control")).toBe("private, max-age=300");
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
