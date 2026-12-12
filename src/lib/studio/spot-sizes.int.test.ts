import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PodProvider } from "../pod/types.ts";
import { saveDesign } from "./designs.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedUser } from "../../test/seed.ts";

// The practice printer, with one hoodie size that has no inside label print area, the way
// a live Printful variant can lack one.
const NO_LABEL = "hoodie-pullover-black-m";

vi.mock("../pod/index.ts", async (original) => {
  const real = await original<typeof import("../pod/index.ts")>();
  return {
    ...real,
    getPodProvider: (...args: Parameters<typeof real.getPodProvider>): PodProvider => {
      const provider = real.getPodProvider(...args);
      return {
        ...provider,
        async getProduct(id) {
          const product = await provider.getProduct(id);
          return {
            ...product,
            variants: product.variants.map((variant) =>
              variant.id === NO_LABEL
                ? { ...variant, printAreas: variant.printAreas.filter((area) => area.placement !== "label_inside") }
                : variant,
            ),
          };
        },
      };
    },
  };
});

const word = (text: string) => [{ id: text, type: "text", text, x: 0.5, y: 0.4, scale: 1, rotation: 0 }];

function hoodie(variantId: string) {
  return {
    title: "Inside mark",
    productId: "hoodie-pullover",
    variantId,
    placement: "front",
    layers: word("FRONT"),
    printFile: pngDataUrl(1800, 1800),
    mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    spots: [{ placement: "label_inside", layers: word("IN") }],
  };
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
});

describe("a printed spot on a size with no print area for it", () => {
  it("is refused in plain words, and saves on a size that has one", async () => {
    await expect(saveDesign("ada", hoodie(NO_LABEL))).rejects.toThrow(
      "Printful can't print the Inside label on that size and colour. Pick another, or clear the Inside label.",
    );
    await expect(saveDesign("ada", hoodie("hoodie-pullover-black-l"))).resolves.toMatchObject({ title: "Inside mark" });
  });
});
