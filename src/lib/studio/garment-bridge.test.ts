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
    expect(resolveTemplateId("tee-heavy", "printful")).toBe("tee-heavy");
    expect(resolveTemplateId("tee-heavy", "sandbox")).toBe("tee-heavy");
    const live = catalogIdFor("printful", "tee-heavy");
    expect(live).toMatch(/^\d+$/);
    expect(resolveTemplateId(live ?? "", "printful")).toBe("tee-heavy");
    expect(catalogIdFor("sandbox", "tee-heavy")).toBe("tee-heavy");
  });

  it("passes an id that is not ours through untouched, and never maps an old all-over id", () => {
    for (const id of ["aop-hoodie", "388", "71"]) {
      expect(resolveTemplateId(id, "printful")).toBeNull();
      expect(resolveTemplateId(id, "sandbox")).toBeNull();
      expect(catalogLookupId("printful", id)).toBe(id);
    }
    expect(resolveTemplateId("", "printful")).toBeNull();
    expect(catalogIdFor("printful", "", "71")).toBe("71");
  });

  it("keeps a practice piece saved on a Printful id on that synced piece, and maps it to the house piece live", () => {
    // Pieces made on the synced full-zip hoodie before it joined the house list carry
    // Printful's ids (943, 24251): practice mode still opens them as that synced piece.
    expect(resolveTemplateId("943", "sandbox")).toBeNull();
    expect(catalogIdFor("sandbox", "943")).toBe("943");
    expect(catalogLookupId("sandbox", "943", "943")).toBe("943");
    expect(resolveTemplateId("943", "printful")).toBe("hoodie-zip");
    expect(catalogIdFor("printful", "943")).toBe("943");
    expect(catalogIdFor("printful", "hoodie-zip")).toBe("943");
    // A house id is a house id in either mode.
    expect(resolveTemplateId("hoodie-zip", "sandbox")).toBe("hoodie-zip");
    expect(catalogIdFor("sandbox", "hoodie-zip")).toBe("hoodie-zip");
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
