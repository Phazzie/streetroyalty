import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_FRONT, STORE_FRONTS, isStoreFront } from "./fronts.ts";

describe("store fronts", () => {
  it("are the poster, the wheatpaste and the corner store, the poster first", () => {
    expect(STORE_FRONTS).toEqual(["poster", "wheatpaste", "corner"]);
    expect(DEFAULT_FRONT).toBe("poster");
  });

  it("know their own ids and nothing else", () => {
    for (const id of STORE_FRONTS) expect(isStoreFront(id)).toBe(true);
    for (const junk of ["Poster", "nope", "", "toString", null, 3, {}]) {
      expect(isStoreFront(junk)).toBe(false);
    }
  });

  it("import nothing, so the browser loads them for free", () => {
    const file = readFileSync(new URL("./fronts.ts", import.meta.url), "utf8");
    expect(file).not.toMatch(/^\s*import\b/m);
  });
});
