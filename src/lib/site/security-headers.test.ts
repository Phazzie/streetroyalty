import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  continueHeaderRoutes,
  continueHeaderRoutesModule,
  OWN_HEADER_ROUTES,
  SECURITY_ROUTE_RULES,
  type VercelRoute,
} from "./security-headers.ts";

const vercelJson = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as Record<
  string,
  unknown
>;

const all = SECURITY_ROUTE_RULES["/**"].headers;
const lower = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));

describe("the safety headers", () => {
  it("sends the standard three on every path", () => {
    expect(lower(all)).toMatchObject({
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "geolocation=(), usb=(), payment=()",
    });
  });

  it("lets only the site itself and grok.com frame it, and limits nothing else", () => {
    const csp = lower(all)["content-security-policy"];
    const directives = csp
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
    expect(directives).toEqual(["frame-ancestors 'self' https://grok.com https://*.grok.com"]);
  });

  it("leaves the camera and microphone alone, and names no retired feature", () => {
    const policy = lower(all)["permissions-policy"];
    expect(policy).not.toMatch(/camera|microphone|interest-cohort/);
  });

  it("never sends a header that would break the Grok preview, sign-in or outside pictures", () => {
    for (const rule of Object.values(SECURITY_ROUTE_RULES)) {
      for (const key of Object.keys(rule.headers)) {
        expect(key).not.toMatch(/^x-frame-options$|^cross-origin-|^strict-transport-security$/i);
      }
    }
  });

  it("keeps server functions and sign-in answers out of shared caches", () => {
    expect(lower(SECURITY_ROUTE_RULES["/_serverFn/**"].headers)["cache-control"]).toBe(
      "private, no-store",
    );
    expect(lower(SECURITY_ROUTE_RULES["/api/auth/**"].headers)["cache-control"]).toBe(
      "private, no-store",
    );
  });
});

/** The route list Nitro's Vercel preset wrote for this app (Dec 12 build), before the fix. */
const NITRO_ROUTES: VercelRoute[] = [
  { headers: { "Cache-Control": "private, no-store" }, src: "/api/auth/(.*)" },
  { headers: { "Cache-Control": "private, no-store" }, src: "/_serverFn/(.*)" },
  { headers: { "cache-control": "public, max-age=31536000, immutable" }, src: "/assets/(.*)" },
  { headers: { "X-Content-Type-Options": "nosniff" }, src: "/(.*)" },
  { handle: "filesystem" },
  { src: "/(.*)", dest: "/__server" },
];

describe("Vercel's routes for the headers", () => {
  it("lets this ticket's header routes carry on, before the filesystem, and leaves Nitro's own alone", () => {
    const routes = continueHeaderRoutes(NITRO_ROUTES);
    const bySrc = (src: string) => routes.find((route) => route.src === src && !route.dest);
    expect(bySrc("/(.*)")?.continue).toBe(true);
    expect(bySrc("/_serverFn/(.*)")?.continue).toBe(true);
    expect(bySrc("/api/auth/(.*)")?.continue).toBe(true);
    // A missing hashed asset must still get Vercel's 404, not the server with an immutable header.
    expect(bySrc("/assets/(.*)")).toEqual(NITRO_ROUTES[2]);
    expect(routes.slice(4)).toEqual(NITRO_ROUTES.slice(4));
    const filesystem = routes.findIndex((route) => route.handle === "filesystem");
    for (const route of routes.filter((r) => r.continue)) {
      expect(routes.indexOf(route)).toBeLessThan(filesystem);
    }
  });

  it("names exactly the paths the route rules cover", () => {
    expect([...OWN_HEADER_ROUTES].sort()).toEqual(["/(.*)", "/_serverFn/(.*)", "/api/auth/(.*)"]);
  });

  it("never touches a redirect or a rewrite on one of those paths", () => {
    const routes: VercelRoute[] = [
      { src: "/(.*)", status: 308, headers: { Location: "/new" } },
      { src: "/(.*)", dest: "/__server" },
    ];
    expect(continueHeaderRoutes(routes)).toEqual(routes);
  });

  it("rewrites the config.json Nitro wrote, after Nitro writes it, and only for Vercel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "headers-"));
    const file = join(dir, "config.json");
    writeFileSync(file, JSON.stringify({ version: 3, routes: NITRO_ROUTES }));
    const hooks: Array<() => Promise<void>> = [];
    const fake = (preset: string) => ({
      options: { preset, output: { dir } },
      hooks: {
        hook: (name: string, fn: () => Promise<void>) => name === "compiled" && hooks.push(fn),
      },
    });

    continueHeaderRoutesModule.setup(fake("node-server") as never);
    expect(hooks).toHaveLength(0);

    continueHeaderRoutesModule.setup(fake("vercel") as never);
    await Promise.all(hooks.map((fn) => fn()));
    const config = JSON.parse(readFileSync(file, "utf8"));
    expect(config).toEqual({ version: 3, routes: continueHeaderRoutes(NITRO_ROUTES) });
  });
});

describe("vercel.json", () => {
  it("still parses and keeps the nightly catalog sync", () => {
    const schedules = vercelJson.schedules as Record<string, { path: string }>;
    expect(schedules["catalog-sync"].path).toBe("/api/cron/catalog");
    expect(vercelJson.installCommand).toBe("npm install --include=dev --no-audit --no-fund");
    expect(vercelJson.buildCommand).toBe("npm run ci");
  });

  it("holds no header rules of its own, and nothing frame-blocking or cross-origin", () => {
    expect(vercelJson.headers).toBeUndefined();
    expect(JSON.stringify(vercelJson)).not.toMatch(
      /x-frame-options|cross-origin-|strict-transport-security/i,
    );
  });
});
