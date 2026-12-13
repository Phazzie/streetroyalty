import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { CHEY_MAKER, LABEL_MAKER } from "../label/launch.ts";
import { PLATFORM } from "../brand/platform.ts";
import { ensureProfile } from "../social/makers.server.ts";
import { saveLook } from "../stores/my-store.server.ts";
import { COLOR } from "../tokens.ts";
import { Route } from "@/routes/api/marks/$handle.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedUser } from "../../test/seed.ts";
import { markForHandle } from "./brand-mark.server.ts";

/**
 * The maker's mark behind /api/marks/<handle>, through the route handler itself, so the
 * status codes and headers are the ones an <img> on the rack meets.
 */

// Lets a test make the database fail, to prove the route never answers with an error.
const db = vi.hoisted(() => ({ down: false }));
vi.mock("../db.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../db.ts")>();
  return {
    ...real,
    getSql: () => (db.down ? Promise.reject(new Error("down")) : real.getSql()),
  };
});

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;

const handlers = () =>
  (Route as unknown as { options: { server: { handlers: { GET: Handler } } } }).options.server.handlers;

const getRaw = (handle: string, search = "") =>
  handlers().GET({
    request: new Request(`https://streetroyalty.test/api/marks/${handle}${search}`),
    params: { handle },
  });

const get = async (handle: string) => {
  const response = await getRaw(handle);
  const location = response.headers.get("location") ?? "";
  if (response.status !== 302 || !location.includes("v=")) return response;
  const next = new URL(location, "https://streetroyalty.test");
  return handlers().GET({
    request: new Request(next),
    params: { handle },
  });
};

const CACHE = "public, max-age=300, s-maxage=300, stale-while-revalidate=86400";
const CSP = "default-src 'none'; style-src 'unsafe-inline'";
const LOGO = pngDataUrl(4, 4);

async function named(userId: string, displayName: string) {
  const profile = await ensureProfile(userId);
  const sql = await getSql();
  await sql`update profiles set display_name = ${displayName} where user_id = ${userId}`;
  return profile.handle;
}

function expectCommon(response: Response) {
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("cache-control")).toBe(CACHE);
  expect([404, 500]).not.toContain(response.status);
}

function expectPlatform(response: Response) {
  expectCommon(response);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(PLATFORM.mark);
}

afterEach(() => {
  db.down = false;
});

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

describe("GET /api/marks/$handle", () => {
  it("hands out a designer's PNG logo as its own bytes", async () => {
    const handle = await named("ada", "Moth Rust");
    await saveLook("ada", { ground: "night", accent: "#ff5a6a", logo: LOGO });

    const response = await get(handle);

    expectCommon(response);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.equals(Buffer.from(LOGO.split(",")[1] ?? "", "base64"))).toBe(true);
  });

  it("sends a mark to an address that changes when the logo changes", async () => {
    const handle = await named("ada", "Moth Rust");
    await saveLook("ada", { ground: "night", accent: "#ff5a6a", logo: LOGO });

    const first = await getRaw(handle);
    expect(first.status).toBe(302);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const firstLocation = first.headers.get("location") ?? "";
    expect(firstLocation).toMatch(new RegExp(`^/api/marks/${handle}\\?v=[a-z0-9]+$`));

    const nextLogo = pngDataUrl(5, 5);
    await saveLook("ada", { ground: "night", accent: "#ff5a6a", logo: nextLogo });
    const second = await getRaw(handle);
    const secondLocation = second.headers.get("location") ?? "";
    expect(second.status).toBe(302);
    expect(secondLocation).not.toBe(firstLocation);

    const stale = new URL(firstLocation, "https://streetroyalty.test");
    const moved = await handlers().GET({ request: new Request(stale), params: { handle } });
    expect(moved.status).toBe(302);
    expect(moved.headers.get("location")).toBe(secondLocation);

    const fresh = new URL(secondLocation, "https://streetroyalty.test");
    const picture = await handlers().GET({ request: new Request(fresh), params: { handle } });
    expect(picture.status).toBe(200);
    const bytes = Buffer.from(await picture.arrayBuffer());
    expect(bytes.equals(Buffer.from(nextLogo.split(",")[1] ?? "", "base64"))).toBe(true);
  });

  it("stitches a monogram for a store with no logo, in the store's accent", async () => {
    const handle = await named("ada", "Moth Rust");
    await saveLook("ada", { ground: "night", accent: "#ff5a6a" });

    const response = await get(handle);

    expectCommon(response);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    const svg = await response.text();
    expect(svg).toContain(">MR</text>");
    expect(svg).toContain('fill="#ff5a6a"');
  });

  it("stitches the display name on decoration red for a maker with no store yet", async () => {
    const handle = await named("bo", "Bo Diddly");

    const response = await get(handle);

    expect(response.status).toBe(200);
    const svg = await response.text();
    expect(svg).toContain(">BD</text>");
    expect(svg).toContain(`fill="${COLOR.accentDeco}"`);
  });

  it("finds a maker whose handle is shorter than a new one may be", async () => {
    const handle = await named("bo", "Bo Diddly");
    const sql = await getSql();
    await sql`update profiles set handle = 'bo' where user_id = 'bo'`;
    expect(handle).not.toBe("bo");

    const response = await get("bo");

    expect(response.status).toBe(200);
    expect(await response.text()).toContain(">BD</text>");
  });

  it("sends Chey's handle to her eye without asking the database", async () => {
    db.down = true;
    const response = await get(CHEY_MAKER.handle);
    expectCommon(response);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/chey/chy-eye.svg");
  });

  it("sends the label, strangers and junk to the site's mark", async () => {
    for (const handle of [LABEL_MAKER.handle, "nobody_here", "..%2F", "../", "a".repeat(300), ""]) {
      expectPlatform(await get(handle));
    }
  });

  it("falls back to the site's mark when the logo is too big or not the picture it claims", async () => {
    const big = `data:image/png;base64,${Buffer.alloc(150_001).toString("base64")}`;
    const lying = `data:image/png;base64,${Buffer.from("GIF89a not a png").toString("base64")}`;
    const { markResponse } = await import("./brand-mark.server.ts");
    expectPlatform(markResponse(big));
    expectPlatform(markResponse(lying));
    expectPlatform(markResponse("data:image/svg+xml,%3Cscript%3E"));
    expectPlatform(markResponse("https://evil.example/x.png"));
  });

  it("falls back to the site's mark when the database fails, and never caches it", async () => {
    const handle = await named("ada", "Moth Rust");
    db.down = true;
    const response = await get(handle);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(PLATFORM.mark);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("gives the label's own profile the site's mark under any handle", async () => {
    await seedUser(LABEL_MAKER.id);
    await ensureProfile(LABEL_MAKER.id);
    const sql = await getSql();
    await sql`update profiles set handle = 'labelhouse' where user_id = ${LABEL_MAKER.id}`;
    expectPlatform(await get("labelhouse"));
  });
});

describe("markForHandle", () => {
  it("normalizes the handle before it looks", async () => {
    const handle = await named("ada", "Moth Rust");
    expect(await markForHandle(`@${handle.toUpperCase()} `)).toMatch(/^data:image\/svg\+xml,/);
  });

  it("gives a handle made before the look-alike rules its own maker's mark, not the site's", async () => {
    const sql = await getSql();
    await sql`
      insert into profiles (user_id, handle, display_name) values ('bo', 'str33t_royalty', 'Moth Rust')
    `;
    const mark = await markForHandle("str33t_royalty");
    expect(mark).not.toBe(PLATFORM.mark);
    expect(mark).toMatch(/^data:image\/svg\+xml,/);
  });
});
