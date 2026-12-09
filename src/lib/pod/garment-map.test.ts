import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createSandboxProvider } from "./sandbox.ts";
import { houseBlank } from "./house-blanks.ts";
import {
  GARMENT_BINDINGS,
  SANDBOX_PLACEMENT_PRODUCT_IDS,
  bindingsFor,
  isPrintfulPlacementProduct,
  isSandboxPlacementProduct,
  normalizeVariantIds,
  productForTemplate,
  templateForProduct,
  templateForVariant,
  variantsForTemplate,
  type GarmentBinding,
} from "./garment-map.ts";

const FIXTURE: GarmentBinding[] = [
  {
    templateId: "aop-hoodie",
    provider: "printful",
    productId: "388",
    variantIds: ["9001", "9002"],
  },
  { templateId: "aop-joggers", provider: "printful", productId: "400", variantIds: ["9001"] },
  { templateId: "short", provider: "sandbox", productId: "aop", variantIds: null },
  { templateId: "aop-hoodie", provider: "sandbox", productId: "aop-hoodie", variantIds: null },
];

describe("garment template mapping", () => {
  it("maps template ids and provider product ids both ways", () => {
    assert.deepEqual(
      bindingsFor("sandbox").map((item) => item.templateId),
      [...SANDBOX_PLACEMENT_PRODUCT_IDS],
    );
    for (const id of SANDBOX_PLACEMENT_PRODUCT_IDS) {
      assert.equal(productForTemplate("sandbox", id), id);
      assert.equal(templateForProduct("sandbox", id), id);
      // Every regular piece is a real Printful product with its variants listed.
      const house = houseBlank(id);
      assert.ok(house, id);
      assert.equal(productForTemplate("printful", id), String(house.printfulId));
      assert.equal(templateForProduct("printful", String(house.printfulId)), id);
      assert.ok((variantsForTemplate("printful", id)?.length ?? 0) > 0);
    }
    // The all-over pieces are gone from the map.
    for (const id of ["aop-hoodie", "388", "400", "801"]) {
      assert.equal(templateForProduct("sandbox", id), null);
      assert.equal(templateForProduct("printful", id), null);
    }
    assert.equal(productForTemplate("sandbox", "not-a-garment"), null);
    assert.equal(templateForProduct("sandbox", "yacht"), null);
    assert.equal(GARMENT_BINDINGS.length, SANDBOX_PLACEMENT_PRODUCT_IDS.length * 2);
  });

  it("maps variant ids both ways, and refuses an ambiguous or unknown one", () => {
    assert.equal(normalizeVariantIds(null), null);
    assert.equal(normalizeVariantIds([]), null);
    assert.deepEqual(normalizeVariantIds([9001, "9002"]), ["9001", "9002"]);
    assert.equal(variantsForTemplate("printful", "aop-hoodie"), null);
    assert.equal(templateForVariant("printful", "10871"), null);
    assert.equal(templateForVariant("printful", "9001"), null);
    assert.deepEqual(variantsForTemplate("printful", "aop-hoodie", FIXTURE), ["9001", "9002"]);
    assert.equal(templateForVariant("printful", "9002", FIXTURE), "aop-hoodie");
    assert.equal(templateForVariant("printful", "9001", FIXTURE), null);
    assert.equal(templateForVariant("printful", "nope", FIXTURE), null);
    assert.equal(templateForVariant("sandbox", "aop-hoodie-printed-m"), null);
    assert.equal(templateForVariant("sandbox", "aop-hoodie"), null);
    assert.equal(templateForVariant("sandbox", "aop-hoodie-printed-m", FIXTURE), "aop-hoodie");
    assert.equal(productForTemplate("printful", "aop-hoodie", FIXTURE), "388");
    assert.equal(templateForProduct("sandbox", "aop-hoodie", FIXTURE), "aop-hoodie");
  });

  it("tells a placement blank by its techniques", () => {
    assert.equal(isSandboxPlacementProduct("tee-heavy"), true);
    assert.equal(isSandboxPlacementProduct("aop-hoodie"), false);
    assert.equal(isPrintfulPlacementProduct("71", ["dtg"]), true);
    assert.equal(isPrintfulPlacementProduct("71", ["DTG"]), true);
    assert.equal(isPrintfulPlacementProduct("71", ["embroidery"]), true);
    assert.equal(isPrintfulPlacementProduct("71", []), false);
    assert.equal(isPrintfulPlacementProduct("71", ["cut-sew"]), false);
    assert.equal(isPrintfulPlacementProduct("71", ["sublimation"]), false);
    assert.equal(isPrintfulPlacementProduct("500", ["cut_sew"]), false);
    assert.equal(isPrintfulPlacementProduct("500", ["dtg", "cut-sew"]), false);
    assert.equal(isPrintfulPlacementProduct("388", ["sublimation"]), false);
    assert.equal(isPrintfulPlacementProduct("yacht", ["dtg"]), true);
    assert.equal(isPrintfulPlacementProduct("999999", []), false);
  });

  it("lists only placement blanks", async () => {
    const page = await createSandboxProvider().listProducts();
    assert.deepEqual(
      page.products.map((item) => item.id).sort(),
      [...SANDBOX_PLACEMENT_PRODUCT_IDS].sort(),
    );
  });
});
