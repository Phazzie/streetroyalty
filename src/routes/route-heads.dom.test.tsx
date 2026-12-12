import { describe, expect, it } from "vitest";
import site from "@/lib/og/site.json";

/** Every page names itself in the tab, so a row of tabs and a search result say which is which. */

type Meta = { title?: string; name?: string; content?: string };
type Options = { head?: (context: Record<string, unknown>) => { meta?: Meta[] } };

async function metaOf(path: string): Promise<Meta[]> {
  const mod = (await import(/* @vite-ignore */ path)) as { Route: { options: Options } };
  return mod.Route.options.head?.({}).meta ?? [];
}

const TITLES: [string, string][] = [
  ["./rack.index.tsx", "The rack · Chey Society"],
  ["./studio.tsx", "Studio · Chey Society"],
  ["./cart.tsx", "Your bag · Chey Society"],
  ["./checkout.tsx", "Checkout · Chey Society"],
  ["./orders.tsx", "Your orders · Chey Society"],
  ["./gallery.tsx", "Saved pieces · Chey Society"],
  ["./login.tsx", "Sign in · Chey Society"],
  ["./me.tsx", "Your account · Chey Society"],
  ["./reset-password.tsx", "Reset password · Chey Society"],
];

describe("page titles", () => {
  it.each(TITLES)("%s is %s", async (path, title) => {
    const meta = await metaOf(path);
    expect(meta.find((item) => item.title)?.title).toBe(title);
  });

  it("gives the rack and the studio a line for search results", async () => {
    for (const path of ["./rack.index.tsx", "./studio.tsx"]) {
      const line = (await metaOf(path)).find((item) => item.name === "description");
      expect(line?.content).toMatch(/^[A-Z].{20,160}\.$/);
    }
  });

  it("keeps the site's name on the home page and adds the share line", async () => {
    const meta = await metaOf("./index.tsx");
    expect(meta.some((item) => item.title)).toBe(false);
    expect(meta).toContainEqual({ name: "description", content: site.description });
  });
});

describe("the share line", () => {
  it("is set once, beside the site's other share settings", () => {
    expect(site).toEqual({
      title: "Chey Society",
      card: "custom",
      color: "0A0A0B",
      description:
        "Black and red streetwear, printed when you order it. Shop the rack or design your own.",
    });
  });
});
