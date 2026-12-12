import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { ALL_LAUNCH_PIECES, printName } from "../label/launch.ts";
import {
  HOUSE_BLANKS,
  houseAreas,
  houseBlank,
  houseVariantIds,
  placementExtraCents,
  printfulVariantFor,
  sizeCode,
} from "./house-blanks.ts";

describe("the house pieces", () => {
  it("are real Printful products, with no hat and no made-up colour", () => {
    assert.deepEqual(
      HOUSE_BLANKS.map((blank) => [blank.id, blank.printfulId]),
      [
        ["tee-heavy", 586],
        ["hoodie-pullover", 380],
        ["crew-sweat", 411],
        ["longsleeve-block", 753],
        ["jogger-court", 412],
        ["tote-corner", 367],
      ],
    );
    assert.equal(houseBlank("hat-dad"), null);
    for (const blank of HOUSE_BLANKS) {
      const ids = houseVariantIds(blank);
      assert.equal(new Set(ids).size, ids.length, `${blank.id} repeats a variant id`);
      for (const color of blank.colors) {
        assert.match(color.hex, /^#[0-9a-f]{6}$/i);
        assert.deepEqual(Object.keys(color.variants), blank.sizes, `${blank.id} ${color.name}`);
      }
      // Only DTG spots: the studio exports one flat picture per spot.
      for (const spot of blank.placements) assert.doesNotMatch(spot.placement, /embroidery|dtf/);
    }
  });

  it("prints the labels only on the four tops, at Printful's sizes and surcharges", () => {
    const spot = (id: string, key: string) => houseBlank(id)?.placements.find((item) => item.placement === key);
    for (const id of ["tee-heavy", "longsleeve-block"]) {
      assert.equal(spot(id, "label_inside"), undefined, id);
      assert.deepEqual(spot(id, "label_outside"), {
        placement: "label_outside",
        title: "Outside label",
        extraCents: 249,
        widthIn: 3,
        heightIn: 3,
        conflicts: ["back"],
      });
    }
    for (const id of ["hoodie-pullover", "crew-sweat"]) {
      assert.deepEqual(spot(id, "label_inside"), {
        placement: "label_inside",
        title: "Inside label",
        extraCents: 99,
        widthIn: 2.5,
        heightIn: 0.94,
        conflicts: ["label_outside"],
      });
      assert.deepEqual(spot(id, "label_outside"), {
        placement: "label_outside",
        title: "Outside label",
        extraCents: 249,
        widthIn: 3,
        heightIn: 3,
        conflicts: ["back", "label_inside"],
      });
      // After the sleeves, inside before outside.
      assert.deepEqual(
        houseBlank(id)?.placements.map((item) => item.placement),
        ["front", "back", "sleeve_left", "sleeve_right", "label_inside", "label_outside"],
      );
    }
    for (const id of ["tee-heavy", "hoodie-pullover", "crew-sweat", "longsleeve-block"]) {
      assert.deepEqual(spot(id, "back")?.conflicts, ["label_outside"], id);
      for (const key of ["front", "sleeve_left", "sleeve_right"]) assert.equal(spot(id, key)?.conflicts, undefined);
    }
    // No two tops share a spot object or its conflicts list.
    const backs = ["tee-heavy", "hoodie-pullover", "crew-sweat", "longsleeve-block"].map((id) => spot(id, "back")!);
    assert.equal(new Set(backs).size, 4);
    assert.equal(new Set(backs.map((item) => item.conflicts)).size, 4);
    for (const id of ["jogger-court", "tote-corner"]) {
      const blank = houseBlank(id)!;
      assert.equal(blank.placements.some((item) => /label/.test(item.placement)), false, id);
      assert.equal(blank.placements.some((item) => item.conflicts), false, id);
    }
  });

  it("lists every spot at the print size Printful's catalog gives it", () => {
    // GET https://api.printful.com/v2/catalog-products/{id}/catalog-variants, read 2026-12-12:
    // the same on every variant the shop lists. label_inside is listed five times; the
    // studio uses the 2.5 x 0.94 strip (Printful's native inside label).
    const catalog: Record<number, Record<string, [number, number]>> = {
      586: { front: [12, 16], back: [12, 16], sleeve_left: [4, 3.5], sleeve_right: [4, 3.5], label_outside: [3, 3] },
      380: {
        front: [12, 12],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_inside: [2.5, 0.94],
        label_outside: [3, 3],
      },
      411: {
        front: [12, 16],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_inside: [2.5, 0.94],
        label_outside: [3, 3],
      },
      753: { front: [12, 16], back: [12, 16], sleeve_left: [3, 12], sleeve_right: [3, 12], label_outside: [3, 3] },
      412: {
        leg_front_left: [3.5, 14.5],
        leg_front_right: [3.5, 14.5],
        leg_back_left: [3.5, 14.5],
        leg_back_right: [3.5, 14.5],
      },
      367: { front: [10, 10], back: [10, 10] },
    };
    for (const blank of HOUSE_BLANKS) {
      const sizes = Object.fromEntries(blank.placements.map((item) => [item.placement, [item.widthIn, item.heightIn]]));
      assert.deepEqual(sizes, catalog[blank.printfulId], blank.id);
    }
  });

  it("keeps the label's stored print files at the size of their spot's print area", () => {
    // The launch pieces' files are rendered ahead (scripts/label/render-launch.mjs); a
    // print size change here needs them rendered again, or Printful gets the old shape.
    for (const piece of ALL_LAUNCH_PIECES) {
      const blank = houseBlank(piece.blank)!;
      for (const spot of piece.spots) {
        const area = houseAreas(blank).find((item) => item.placement === spot.placement)!;
        const png = readFileSync(new URL(`../label/prints/${printName(piece, spot.placement)}`, import.meta.url));
        const size = [png.readUInt32BE(16), png.readUInt32BE(20)];
        assert.deepEqual(size, [area.widthIn * area.dpi, area.heightIn * area.dpi], printName(piece, spot.placement));
      }
    }
  });

  it("maps a sandbox variant to the same colour and size on Printful", () => {
    assert.equal(printfulVariantFor("tee-heavy-black-m"), "15115");
    assert.equal(printfulVariantFor("crew-sweat-bone-3xl"), "20352");
    assert.equal(printfulVariantFor("tote-corner-oyster-one-size"), "10458");
    assert.equal(printfulVariantFor("tee-heavy-hot-pink-m"), null);
    assert.equal(printfulVariantFor("aop-hoodie-printed-m"), null);
    assert.equal(sizeCode("One size"), "one-size");
  });

  it("adds each spot's surcharge once", () => {
    const tee = houseBlank("tee-heavy");
    assert.equal(placementExtraCents(tee, ["front"]), 0);
    assert.equal(placementExtraCents(tee, ["front", "back", "back", "sleeve_left"]), 595 + 249);
    assert.equal(placementExtraCents(null, ["back"]), 0);
    assert.equal(placementExtraCents(houseBlank("hoodie-pullover"), ["front", "label_inside"]), 99);
  });

  it("keeps every colour the launch pieces and the home page name", () => {
    // stock.server.ts picks each launch piece's colour by its code; home.tsx draws its rack the same way.
    const home = readFileSync(new URL("../../components/site/home.tsx", import.meta.url), "utf8");
    const homeCodes = [...home.matchAll(/rackPiece\("([^"]+)", "([^"]+)"/g)].map((match) => ({ blank: match[1]!, color: match[2]! }));
    assert.ok(homeCodes.length > 0, "home.tsx draws no rack pieces");
    for (const piece of [...ALL_LAUNCH_PIECES, ...homeCodes]) {
      const blank = houseBlank(piece.blank);
      assert.ok(blank, `no house piece ${piece.blank}`);
      assert.ok(
        blank.colors.some((color) => color.code === piece.color),
        `${piece.blank} has no colour ${piece.color}`,
      );
    }
  });
});
