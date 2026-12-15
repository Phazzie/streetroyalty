import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { robotsTxt, siteOrigin, SITEMAP_LIMIT, sitemapXml } from "./crawl.ts";

function parse(xml: string): Document {
  const doc = new new Window().DOMParser().parseFromString(xml, "application/xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc as unknown as Document;
}

describe("the site's own origin", () => {
  it("is APP_PUBLIC_URL when that is an https address", () => {
    expect(siteOrigin("https://cheysociety.com/", "http://127.0.0.1:3000/robots.txt")).toBe(
      "https://cheysociety.com",
    );
    expect(siteOrigin(" https://cheysociety.com/shop ", "http://x/robots.txt")).toBe(
      "https://cheysociety.com",
    );
  });

  it("is the request's origin otherwise", () => {
    for (const configured of [undefined, "", "http://cheysociety.com", "not a url", "ftp://x"]) {
      expect(siteOrigin(configured, "http://127.0.0.1:8226/robots.txt?x=1")).toBe(
        "http://127.0.0.1:8226",
      );
    }
  });
});

describe("robots.txt", () => {
  const body = robotsTxt("https://cheysociety.com");
  const lines = body.split("\n");

  it("lets crawlers read the site, and never shuts it", () => {
    expect(lines[0]).toBe("User-agent: *");
    expect(lines).toContain("Allow: /");
    expect(lines).not.toContain("Disallow: /");
    expect(lines.filter((line) => /^Disallow:\s*\/?\s*$/.test(line))).toEqual([]);
  });

  it("keeps out the pages about one person or behind sign-in", () => {
    for (const path of [
      "/api/",
      "/cart",
      "/checkout",
      "/orders",
      "/me",
      "/gallery",
      "/store",
      "/shop-orders",
      "/reports",
      "/budgets",
      "/go-live",
      "/login",
      "/reset-password",
    ]) {
      expect(lines).toContain(`Disallow: ${path}`);
    }
  });

  it("still lets crawlers fetch piece pictures under /api/pieces/", () => {
    expect(lines).toContain("Allow: /api/pieces/");
    // Crawlers follow the longest matching rule, so the narrower Allow beats Disallow: /api/.
    expect("Allow: /api/pieces/".length).toBeGreaterThan("Disallow: /api/".length);
  });

  it("points at the sitemap by its full address", () => {
    expect(lines).toContain("Sitemap: https://cheysociety.com/sitemap.xml");
  });
});

describe("sitemap.xml", () => {
  const origin = "https://cheysociety.com";

  it("is well-formed and lists the site's pages, pieces and makers", () => {
    const doc = parse(
      sitemapXml(origin, {
        pieces: [{ slug: "night-bus", updatedAt: new Date("2026-12-01T10:00:00Z") }],
        makers: ["ada"],
        guides: ["ada"],
      }),
    );
    const locs = [...doc.getElementsByTagName("loc")].map((node) => node.textContent);
    expect(locs).toContain("https://cheysociety.com/");
    expect(locs).toContain("https://cheysociety.com/rack");
    expect(locs).toContain("https://cheysociety.com/terms");
    expect(locs).toContain("https://cheysociety.com/rack/night-bus");
    expect(locs).toContain("https://cheysociety.com/m/ada");
    expect(locs).toContain("https://cheysociety.com/guide/ada");
    const lastmods = [...doc.getElementsByTagName("lastmod")].map((node) => node.textContent);
    expect(lastmods).toEqual(["2026-12-01T10:00:00.000Z"]);
  });

  it("escapes every address", () => {
    const xml = sitemapXml(origin, {
      pieces: [{ slug: "salt&pepper", updatedAt: new Date("2026-12-01T10:00:00Z") }],
      makers: ["a<b>&'\""],
      guides: ["a<b>&'\""],
    });
    expect(xml).toContain("<loc>https://cheysociety.com/guide/a%3Cb%3E&amp;&apos;%22</loc>");
    expect(xml).toContain("<loc>https://cheysociety.com/rack/salt&amp;pepper</loc>");
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|apos;|quot;)/);
    const locs = [...parse(xml).getElementsByTagName("loc")].map((node) => node.textContent);
    expect(locs).toContain("https://cheysociety.com/rack/salt&pepper");
  });

  it("lists pieces before makers, so makers never push pieces out", () => {
    const xml = sitemapXml(origin, {
      pieces: [{ slug: "night-bus", updatedAt: new Date("2026-12-01T10:00:00Z") }],
      makers: ["ada"],
      guides: ["ada"],
    });
    expect(xml.indexOf("/rack/night-bus")).toBeLessThan(xml.indexOf("/m/ada"));
    expect(xml.indexOf("/m/ada")).toBeLessThan(xml.indexOf("/guide/ada"));
  });

  it("stops at its limit, keeping the site's pages and the newest pieces", () => {
    const pieces = Array.from({ length: SITEMAP_LIMIT + 10 }, (_, index) => ({
      slug: `p${index}`,
      updatedAt: new Date(Date.UTC(2026, 0, 1) - index * 1000),
    }));
    const xml = sitemapXml(origin, { pieces, makers: ["ada"], guides: ["ada"] });
    expect(xml).not.toContain("/m/ada</loc>");
    const count = xml.match(/<url>/g)?.length ?? 0;
    expect(count).toBe(SITEMAP_LIMIT);
    expect(xml).toContain("/rack/p0</loc>");
    expect(xml).toContain("https://cheysociety.com/terms</loc>");
    expect(xml).not.toContain(`/rack/p${SITEMAP_LIMIT + 9}</loc>`);
  });
});
