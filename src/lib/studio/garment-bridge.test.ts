import { describe, expect, it } from "vitest";
import {
  activePrinter,
  catalogIdFor,
  catalogLookupId,
  isPlacementBound,
  resolveTemplateId,
} from "./garment-bridge.ts";

describe("house blanks and printer catalog ids", () => {
  it("reads a house blank from its own id or its Printful catalog id", () => {
    expect(resolveTemplateId("tee-heavy")).toBe("tee-heavy");
    const live = catalogIdFor("printful", "tee-heavy");
    expect(live).toMatch(/^\d+$/);
    expect(resolveTemplateId(live ?? "")).toBe("tee-heavy");
    expect(catalogIdFor("sandbox", "tee-heavy")).toBe("tee-heavy");
  });

  it("passes an id that is not ours through untouched, and never maps an old all-over id", () => {
    for (const id of ["aop-hoodie", "388", "71"]) {
      expect(resolveTemplateId(id)).toBeNull();
      expect(catalogLookupId("printful", id)).toBe(id);
    }
    expect(resolveTemplateId("")).toBeNull();
    expect(catalogIdFor("printful", "", "71")).toBe("71");
  });

  it("orders a house blank only where the printer binds it", () => {
    expect(isPlacementBound("sandbox", "tee-heavy")).toBe(true);
    expect(isPlacementBound("printful", "hoodie-pullover")).toBe(true);
    expect(isPlacementBound("printful", "aop-hoodie")).toBe(false);
    expect(isPlacementBound("sandbox", "yacht")).toBe(false);
  });

  it("picks the printer from the shop's mode", () => {
    expect(activePrinter("live")).toBe("printful");
    expect(activePrinter("sandbox")).toBe("sandbox");
  });
});
