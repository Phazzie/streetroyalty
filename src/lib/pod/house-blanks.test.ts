import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_LAUNCH_PIECES, printName } from "../label/launch.ts";
import {
  HOUSE_BLANKS,
  houseAreas,
  houseBlank,
  houseVariantIds,
  placementExtraCents,
  printfulVariantFor,
  sizeCode,
  techniqueClashes,
} from "./house-blanks.ts";

const STITCHED_TOP = ["embroidery_chest_left", "embroidery_wrist_left", "embroidery_wrist_right"];

describe("the house pieces", () => {
  it("are real Printful products, with no made-up colour", () => {
    assert.deepEqual(
      HOUSE_BLANKS.map((blank) => [blank.id, blank.printfulId]),
      [
        ["tee-heavy", 586],
        ["hoodie-pullover", 380],
        ["crew-sweat", 411],
        ["longsleeve-block", 753],
        ["jogger-court", 412],
        ["tote-corner", 367],
        ["cap-dad", 206],
        ["beanie-cuffed", 266],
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
      // No DTF: it needs another kind of file than the one flat picture per spot.
      for (const spot of blank.placements) assert.doesNotMatch(spot.placement, /dtf/);
    }
  });

  it("prints the labels only on the four tops, at Printful's sizes and surcharges", () => {
    const spot = (id: string, key: string) => houseBlank(id)?.placements.find((item) => item.placement === key);
    for (const id of ["tee-heavy", "longsleeve-block"]) {
      assert.equal(spot(id, "label_inside"), undefined, id);
      assert.deepEqual(spot(id, "label_outside"), {
        placement: "label_outside",
        title: "Outside label",
        extraCents: id === "tee-heavy" ? 275 : 249,
        widthIn: 3,
        heightIn: 3,
        conflicts: ["back"],
      });
    }
    for (const id of ["hoodie-pullover", "crew-sweat"]) {
      assert.deepEqual(spot(id, "label_inside"), {
        placement: "label_inside",
        title: "Inside label",
        extraCents: 150,
        widthIn: 2.5,
        heightIn: 0.94,
        conflicts: ["label_outside"],
      });
      assert.deepEqual(spot(id, "label_outside"), {
        placement: "label_outside",
        title: "Outside label",
        extraCents: 275,
        widthIn: 3,
        heightIn: 3,
        conflicts: ["back", "label_inside"],
      });
      // After the sleeves, inside before outside, then the stitched spots.
      assert.deepEqual(houseBlank(id)?.placements.map((item) => item.placement), [
        "front",
        "back",
        "sleeve_left",
        "sleeve_right",
        "label_inside",
        "label_outside",
        ...STITCHED_TOP,
      ]);
    }
    for (const id of ["tee-heavy", "hoodie-pullover", "crew-sweat", "longsleeve-block"]) {
      assert.deepEqual(spot(id, "back")?.conflicts, ["label_outside"], id);
      // The front clashes only with the stitched left chest; the sleeves only with the wrists.
      assert.deepEqual(spot(id, "front")?.conflicts, ["embroidery_chest_left"], id);
      const wrists = id === "hoodie-pullover" || id === "crew-sweat" ? ["embroidery_wrist_left", "embroidery_wrist_right"] : undefined;
      for (const key of ["sleeve_left", "sleeve_right"]) assert.deepEqual(spot(id, key)?.conflicts, wrists, id);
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
      586: {
        front: [12, 16],
        back: [12, 16],
        sleeve_left: [4, 3.5],
        sleeve_right: [4, 3.5],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
      },
      380: {
        front: [12, 12],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_inside: [2.5, 0.94],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
        embroidery_wrist_left: [2, 3],
        embroidery_wrist_right: [2, 3],
      },
      411: {
        front: [12, 16],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_inside: [2.5, 0.94],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
        embroidery_wrist_left: [2, 3],
        embroidery_wrist_right: [2, 3],
      },
      753: {
        front: [12, 16],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
      },
      412: {
        leg_front_left: [3.5, 14.5],
        leg_front_right: [3.5, 14.5],
        leg_back_left: [3.5, 14.5],
        leg_back_right: [3.5, 14.5],
      },
      367: { front: [10, 10], back: [10, 10] },
      206: { embroidery_front: [4, 1.75], embroidery_back: [2, 1] },
      266: { embroidery_front: [5, 1.75] },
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

  it("charges Printful's v2 list prices, the higher of no region and North America, never lowered", () => {
    const cents = (id: string, color: string, size: string) => houseBlank(id)!.colors.find((item) => item.code === color)!.variants[size]!.cents;
    const extra = (id: string, key: string) => houseBlank(id)!.placements.find((item) => item.placement === key)!.extraCents;
    expect([
      cents("tee-heavy", "black", "S"),
      cents("tee-heavy", "black", "3XL"),
      cents("tee-heavy", "ivory", "3XL"),
      cents("tee-heavy", "chalky-mint", "4XL"),
      cents("tee-heavy", "violet", "4XL"),
    ]).toEqual([1975, 2050, 2025, 2175, 2395]);
    expect([
      cents("hoodie-pullover", "black", "3XL"),
      cents("hoodie-pullover", "white", "3XL"),
      cents("hoodie-pullover", "bone", "S"),
      cents("hoodie-pullover", "white", "M"),
    ]).toEqual([3325, 3184, 2784, 3050]);
    expect([
      cents("crew-sweat", "black", "L"),
      cents("crew-sweat", "black", "M"),
      cents("crew-sweat", "bone", "3XL"),
      cents("crew-sweat", "agave", "2XL"),
      cents("crew-sweat", "white", "3XL"),
    ]).toEqual([2675, 2725, 2853, 2653, 2853]);
    expect(cents("tote-corner", "black", "One size")).toBe(1775);
    expect(cents("longsleeve-block", "black", "S")).toBe(2001);
    expect(cents("jogger-court", "black", "2XL")).toBe(3198);
    expect(cents("cap-dad", "spruce", "One size")).toBe(1575);
    for (const id of ["tee-heavy", "hoodie-pullover", "crew-sweat", "tote-corner"]) expect(extra(id, "back"), id).toBe(675);
    expect(extra("longsleeve-block", "back")).toBe(595);
    expect([extra("hoodie-pullover", "label_inside"), extra("crew-sweat", "label_inside")]).toEqual([150, 150]);
    expect(["tee-heavy", "hoodie-pullover", "crew-sweat", "longsleeve-block"].map((id) => extra(id, "label_outside"))).toEqual([275, 275, 275, 249]);
    expect(extra("tee-heavy", "sleeve_left")).toBe(275);
    expect(["hoodie-pullover", "crew-sweat"].map((id) => extra(id, "sleeve_right"))).toEqual([675, 675]);
    expect(extra("cap-dad", "embroidery_back")).toBe(350);
  });

  it("adds each spot's surcharge once", () => {
    const tee = houseBlank("tee-heavy");
    assert.equal(placementExtraCents(tee, ["front"]), 0);
    assert.equal(placementExtraCents(tee, ["front", "back", "back", "sleeve_left"]), 675 + 275);
    assert.equal(placementExtraCents(null, ["back"]), 0);
    assert.equal(placementExtraCents(houseBlank("hoodie-pullover"), ["front", "label_inside"]), 150);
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

describe("the stitched spots", () => {
  const spot = (id: string, key: string) => houseBlank(id)?.placements.find((item) => item.placement === key);

  it("puts a left chest on the four tops and wrists on the hoodie and crew, at Printful's sizes and our surcharges", () => {
    const surcharge: Record<string, number> = { "tee-heavy": 350, "longsleeve-block": 295, "hoodie-pullover": 357, "crew-sweat": 350 };
    for (const [id, cents] of Object.entries(surcharge)) {
      assert.deepEqual(
        { ...spot(id, "embroidery_chest_left"), conflicts: undefined },
        { placement: "embroidery_chest_left", title: "Left chest (stitched)", extraCents: cents, widthIn: 4, heightIn: 4, technique: "embroidery", conflicts: undefined },
        id,
      );
      const wrists = ["embroidery_wrist_left", "embroidery_wrist_right"].map((key) => spot(id, key));
      if (id === "hoodie-pullover" || id === "crew-sweat") {
        assert.deepEqual(wrists.map((item) => [item?.title, item?.widthIn, item?.heightIn, item?.extraCents, item?.technique]), [
          ["Left wrist (stitched)", 2, 3, cents, "embroidery"],
          ["Right wrist (stitched)", 2, 3, cents, "embroidery"],
        ]);
      } else {
        assert.deepEqual(wrists, [undefined, undefined], id);
      }
    }
    for (const id of ["jogger-court", "tote-corner"]) {
      assert.equal(houseBlank(id)!.placements.some((item) => item.technique === "embroidery"), false, id);
    }
  });

  it("lets a top be printed and stitched at once: only Printful's wrist or sleeves, and our front or left chest, clash", () => {
    for (const blank of HOUSE_BLANKS) {
      // Every list is two-way.
      for (const a of blank.placements) for (const other of a.conflicts ?? []) {
        assert.ok(blank.placements.find((item) => item.placement === other)?.conflicts?.includes(a.placement), `${blank.id} ${a.placement} / ${other}`);
      }
    }
    for (const id of ["hoodie-pullover", "crew-sweat"]) {
      for (const wrist of ["embroidery_wrist_left", "embroidery_wrist_right"]) {
        assert.deepEqual(spot(id, wrist)?.conflicts, ["sleeve_left", "sleeve_right"], `${id} ${wrist}`);
      }
      for (const key of ["front", "back", "label_inside", "label_outside"]) {
        assert.equal(spot(id, key)?.conflicts?.some((other) => other.startsWith("embroidery_wrist")) ?? false, false, `${id} ${key}`);
      }
    }
    for (const id of ["tee-heavy", "hoodie-pullover", "crew-sweat", "longsleeve-block"]) {
      assert.deepEqual(spot(id, "embroidery_chest_left")?.conflicts, ["front"], id);
      assert.deepEqual(spot(id, "front")?.conflicts, ["embroidery_chest_left"], id);
    }
  });

  it("charges a top printed and stitched its front's v2 list price, and nothing else carries a mix charge", () => {
    assert.deepEqual(
      HOUSE_BLANKS.map((blank) => [blank.printfulId, blank.mixCents]),
      [[586, 675], [380, 675], [411, 675], [753, 595], [412, undefined], [367, undefined], [206, undefined], [266, undefined]],
    );
  });

  it("lists, for live mode until MIXED_LIVE flips, each spot's spots of the other technique", () => {
    const clashes = techniqueClashes(houseBlank("hoodie-pullover")!);
    const printed = ["front", "back", "sleeve_left", "sleeve_right", "label_inside", "label_outside"];
    for (const key of printed) assert.deepEqual(clashes[key], STITCHED_TOP, key);
    for (const key of STITCHED_TOP) assert.deepEqual(clashes[key], printed, key);
    assert.deepEqual(techniqueClashes(houseBlank("tee-heavy")!).embroidery_chest_left, ["front", "back", "sleeve_left", "sleeve_right", "label_outside"]);
    // Nothing to keep apart on a piece of one technique.
    for (const id of ["cap-dad", "beanie-cuffed", "jogger-court", "tote-corner"]) {
      for (const list of Object.values(techniqueClashes(houseBlank(id)!))) assert.deepEqual(list, [], id);
    }
  });

  it("offers the dad hat and the beanie, stitched in one size, in Printful's colours", () => {
    const cap = houseBlank("cap-dad")!;
    const beanie = houseBlank("beanie-cuffed")!;
    for (const blank of [cap, beanie]) {
      assert.equal(blank.technique, "embroidery");
      assert.deepEqual(blank.sizes, ["One size"]);
      for (const item of blank.placements) assert.equal(item.conflicts, undefined, item.placement);
    }
    assert.deepEqual(
      cap.placements.map((item) => [item.placement, item.title, item.widthIn, item.heightIn, item.extraCents]),
      [
        ["embroidery_front", "Front", 4, 1.75, 0],
        ["embroidery_back", "Back", 2, 1, 350],
      ],
    );
    assert.deepEqual(
      beanie.placements.map((item) => [item.placement, item.title, item.widthIn, item.heightIn, item.extraCents]),
      [["embroidery_front", "Front", 5, 1.75, 0]],
    );
    // v2 catalog-variants and /prices, read 2026-12-12: the higher list price of no region and
    // North America (spruce and green camo are 15.75 there, 14.94 with no region).
    const row = (blank: typeof cap) => blank.colors.map((item) => [item.code, item.hex, item.variants["One size"]!.id, item.variants["One size"]!.cents]);
    assert.deepEqual(row(cap), [
      ["black", "#181717", 7854, 1795], ["white", "#ffffff", 7853, 1795], ["khaki", "#b49771", 7855, 1795],
      ["stone", "#d6bdad", 7859, 1795], ["navy", "#182031", 7857, 1795], ["light-blue", "#b5cbda", 7856, 1795],
      ["pink", "#fab2ba", 7858, 1795], ["cranberry", "#a3001b", 12735, 1795], ["dark-grey", "#39353a", 12736, 1795],
      ["spruce", "#183a31", 8745, 1575], ["green-camo", "#415446", 9794, 1575],
    ]);
    assert.deepEqual(row(beanie), [
      ["black", "#0c0c0c", 8936, 1625], ["white", "#ffffff", 8938, 1625], ["heather-grey", "#a19f9b", 8937, 1625],
      ["dark-grey", "#2d2a2a", 12881, 1625], ["navy", "#141323", 8940, 1625], ["royal", "#222985", 17496, 1625],
      ["red", "#b91616", 8939, 1625], ["baby-pink", "#ffc6cd", 17494, 1625], ["gold", "#ffa913", 12882, 1625],
      ["olive", "#41401d", 17495, 1625], ["spruce", "#005234", 8941, 1625], ["brown", "#1f0a03", 12880, 1625],
    ]);
    assert.equal(printfulVariantFor("cap-dad-black-one-size"), "7854");
    assert.equal(printfulVariantFor("beanie-cuffed-gold-one-size"), "12882");
  });

  it("never sells a stitched top below what Printful charges for it", () => {
    // Printful, 2026-12-12 (v2 /prices, list): the variant where embroidery costs the
    // most over DTG on each top, and Printful's surcharge for each stitched spot after the first.
    const printful = [
      { id: "hoodie-pullover", dtg: 2595, embroidery: 2850, extra: 350 },
      { id: "crew-sweat", dtg: 2395, embroidery: 2575, extra: 350 },
      { id: "tee-heavy", dtg: 2195, embroidery: 2475, extra: 350 },
      { id: "longsleeve-block", dtg: 2001, embroidery: 2209, extra: 295 },
    ];
    for (const top of printful) {
      const blank = houseBlank(top.id)!;
      const stitched = blank.placements.filter((item) => item.technique === "embroidery").map((item) => item.placement);
      // One spot on the tee and long-sleeve, up to three on the hoodie and crew.
      for (let n = 1; n <= stitched.length; n += 1) {
        const ours = top.dtg + placementExtraCents(blank, stitched.slice(0, n));
        const theirs = top.embroidery + top.extra * (n - 1);
        assert.ok(ours >= theirs, `${top.id} with ${n} stitched spots: ${ours} < ${theirs}`);
      }
    }
  });
});
