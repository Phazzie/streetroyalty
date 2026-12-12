import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { DesignLayer } from "./layers.ts";
import { fitSave, SAVE_LIMIT, saveWeight, tooBigNote } from "./save-weight.ts";

const picture = (id: string, size: number): DesignLayer => ({
  id,
  type: "image",
  src: `data:image/png;base64,${"A".repeat(size)}`,
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
});
const words: DesignLayer = {
  id: "w",
  type: "text",
  text: "NO SLEEP",
  font: "Archivo Black",
  color: "#ffffff",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
};
const titles = (key: string) => ({ front: "Front", back: "Back", label_outside: "Outside label" })[key] ?? key;

describe("how heavy a save is", () => {
  it("lets a light save through", () => {
    const weight = saveWeight({ placement: "front", layers: [words, picture("a", 1_000)], spots: [], mockupUrl: null });
    assert.equal(weight.over, false);
    assert.equal(weight.heaviest, null);
    assert.ok(weight.bytes > 1_000 && weight.bytes < 2_000);
  });

  it("counts bytes, not characters", () => {
    const ascii = saveWeight({ placement: "front", layers: [], title: "aa" }).bytes;
    const wide = saveWeight({ placement: "front", layers: [], title: "éé" }).bytes;
    assert.equal(wide - ascii, 2);
  });

  it("names the heaviest picture's spot and its place among that spot's pictures, top of the list first", () => {
    const weight = saveWeight({
      placement: "front",
      layers: [picture("a", 1_500_000), words],
      spots: [{ placement: "back", layers: [picture("b", 2_500_000), picture("c", 400_000), words], printFileId: null }],
    });
    assert.equal(weight.over, true);
    // The Layers panel lists the top layer first: c, then b. Words don't count as pictures.
    assert.deepEqual(weight.heaviest, { placement: "back", nth: 2 });
  });

  it("drops a drawn mockup to fit, and keeps a photo's address", () => {
    const body = { placement: "front", layers: [picture("a", 4_000_000)], spots: [], mockupUrl: `data:image/svg+xml,${"x".repeat(300_000)}` };
    assert.equal(saveWeight(body).over, true);
    const fitted = fitSave(body, { dropMockup: true });
    assert.equal(fitted.weight.over, false);
    assert.equal(fitted.body.mockupUrl, null);
    // Publishing keeps its mockup and is simply told it's too big.
    const kept = fitSave(body, { dropMockup: false });
    assert.equal(kept.weight.over, true);
    assert.equal(kept.body.mockupUrl, body.mockupUrl);
    // A light save keeps its drawn mockup.
    const light = { ...body, layers: [picture("a", 10)] };
    assert.equal(fitSave(light, { dropMockup: true }).body.mockupUrl, light.mockupUrl);
  });

  it("stays too big when the mockup was not the weight", () => {
    const body = { placement: "front", layers: [picture("a", SAVE_LIMIT)], spots: [], mockupUrl: "data:image/svg+xml,x" };
    const fitted = fitSave(body, { dropMockup: true });
    assert.equal(fitted.weight.over, true);
    assert.deepEqual(fitted.weight.heaviest, { placement: "front", nth: 1 });
  });
});

describe("the too-big note", () => {
  it("gives the size to one decimal, the limit, and the picture to shrink", () => {
    assert.equal(
      tooBigNote({ bytes: 4_512_345, over: true, heaviest: { placement: "back", nth: 2 } }, titles),
      "This piece is too big to save (about 4.5 MB; the limit is 4.2). The heaviest picture is the second picture on the Back. Shrink it with Clean it up or use a smaller file.",
    );
  });

  it("still says what to do with no picture to name", () => {
    assert.equal(
      tooBigNote({ bytes: 4_300_000, over: true, heaviest: null }, titles),
      "This piece is too big to save (about 4.3 MB; the limit is 4.2). Take a picture off or use smaller files.",
    );
  });
});
