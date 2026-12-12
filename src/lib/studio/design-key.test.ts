import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { designVisualKey } from "./design-key.ts";

describe("designVisualKey", () => {
  it("changes when the picture changes and stays put when it does not", () => {
    const base = {
      productId: "tee",
      variantId: "black-m",
      placement: "front",
      layers: [{ id: "a", text: "SR" }],
    };
    assert.equal(
      designVisualKey(base),
      designVisualKey({ ...base, layers: [{ id: "a", text: "SR" }] }),
    );
    assert.notEqual(designVisualKey(base), designVisualKey({ ...base, variantId: "white-m" }));
    assert.notEqual(designVisualKey(base), designVisualKey({ ...base, placement: "back" }));
    assert.notEqual(
      designVisualKey(base),
      designVisualKey({ ...base, layers: [{ id: "a", text: "NOW" }] }),
    );
  });

  it("ignores the lock, which changes nothing in the picture", () => {
    const base = {
      productId: "tee",
      variantId: "black-m",
      placement: "front",
      layers: [{ id: "a", text: "SR" }, { id: "b", text: "CREW", hidden: true }],
    };
    const locked = { ...base, layers: [{ id: "a", text: "SR", locked: true }, { id: "b", text: "CREW", hidden: true, locked: true }] };
    assert.equal(designVisualKey(locked), designVisualKey(base));
    // Old layers carry no lock, so their keys are exactly what they were.
    assert.equal(
      designVisualKey(base),
      JSON.stringify({ productId: "tee", variantId: "black-m", placement: "front", layers: base.layers }),
    );
    // Hide and flips still change the picture.
    assert.notEqual(designVisualKey({ ...base, layers: [{ id: "a", text: "SR", flipX: true }] }), designVisualKey(base));
    assert.notEqual(designVisualKey({ ...base, layers: [{ id: "a", text: "SR", hidden: true }] }), designVisualKey(base));
  });
});
