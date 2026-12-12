import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  continueHeaderRoutes,
  continueHeaderRoutesModule,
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

describe("Vercel's routes for the headers", () => {
  it("lets a header-only route carry on to the page, and leaves the rest alone", () => {
    const routes: VercelRoute[] = [
      { src: "/_serverFn/(.*)", headers: { "Cache-Control": "private, no-store" } },
      { src: "/(.*)", headers: { "X-Content-Type-Options": "nosniff" } },
      { src: "/old", status: 308, headers: { Location: "/new" } },
      { src: "/assets/(.*)", headers: { "cache-control": "immutable" }, continue: true },
      { handle: "filesystem" },
      { src: "/(.*)", dest: "/__server" },
    ];
    expect(continueHeaderRoutes(routes)).toEqual([
      { src: "/_serverFn/(.*)", headers: { "Cache-Control": "private, no-store" }, continue: true },
      { src: "/(.*)", headers: { "X-Content-Type-Options": "nosniff" }, continue: true },
      { src: "/old", status: 308, headers: { Location: "/new" } },
      { src: "/assets/(.*)", headers: { "cache-control": "immutable" }, continue: true },
      { handle: "filesystem" },
      { src: "/(.*)", dest: "/__server" },
    ]);
  });

  it("rewrites the config.json Nitro wrote, after Nitro writes it, and only for Vercel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "headers-"));
    const file = join(dir, "config.json");
    writeFileSync(
      file,
      JSON.stringify({ version: 3, routes: [{ src: "/(.*)", headers: { a: "b" } }] }),
    );
    const hooks: Array<() => Promise<void>> = [];
    const fake = (preset: string) => ({
      options: { preset, output: { dir } },
      hooks: {
        hook: (name: string, fn: () => Promise<void>) => name === "compiled" && hooks.push(fn),
      },
    });

    continueHeaderRoutesModule.setup(fake("node-server") as never);
    await Promise.all(hooks.map((fn) => fn()));
    expect(JSON.parse(readFileSync(file, "utf8")).routes[0].continue).toBeUndefined();

    hooks.length = 0;
    continueHeaderRoutesModule.setup(fake("vercel") as never);
    await Promise.all(hooks.map((fn) => fn()));
    const config = JSON.parse(readFileSync(file, "utf8"));
    expect(config).toEqual({
      version: 3,
      routes: [{ src: "/(.*)", headers: { a: "b" }, continue: true }],
    });
  });
});

describe("vercel.json", () => {
  it("still parses and keeps the nightly catalog sync", () => {
    const schedules = vercelJson.schedules as Record<string, { path: string }>;
    expect(schedules["catalog-sync"].path).toBe("/api/cron/catalog");
    expect(vercelJson.installCommand).toBe("npm install --include=dev --no-audit --no-fund");
    expect(vercelJson.buildCommand).toBe("npm run ci");
  });

  it("sends the same headers as the route rules, path for path", () => {
    const rules = vercelJson.headers as Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    const fromJson = Object.fromEntries(
      rules.map((rule) => [
        rule.source,
        Object.fromEntries(rule.headers.map(({ key, value }) => [key, value])),
      ]),
    );
    const fromRules = Object.fromEntries(
      Object.entries(SECURITY_ROUTE_RULES).map(([path, rule]) => [
        path.replace("/**", "/(.*)"),
        rule.headers,
      ]),
    );
    expect(fromJson).toEqual(fromRules);
  });

  it("holds no frame-blocking or cross-origin header anywhere", () => {
    expect(JSON.stringify(vercelJson)).not.toMatch(
      /x-frame-options|cross-origin-|strict-transport-security/i,
    );
  });
});
