import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_LAUNCH_PIECES, printName } from "../label/launch.ts";
import {
  HOUSE_BLANKS,
  houseAreas,
  houseBlank,
  houseVariantIds,
  includedLeg,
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
        ["cap-snapback", 77],
        ["cap-trucker", 252],
        ["hat-bucket", 379],
        ["tee-box", 917],
        ["hoodie-oversized", 892],
        ["hoodie-zip", 943],
        ["hoodie-dyed", 970],
        ["shorts-fleece", 482],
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
      // Published embroidery areas. catalog-variants could not be read without a Printful key.
      77: {
        embroidery_front: [5.5, 2],
        embroidery_front_large: [6.3, 2.56],
        embroidery_back: [2, 1],
        embroidery_left: [2, 1],
        embroidery_right: [2, 1],
      },
      252: { embroidery_front: [4, 1.75], embroidery_front_large: [5.9, 2] },
      379: { embroidery_front: [5.5, 2] },
      // 917's inside label is listed at 3 x 3 and at 3 x 1.13: the strip is the one used.
      917: {
        front: [12, 16],
        back: [12, 16],
        sleeve_left: [4, 3.5],
        sleeve_right: [4, 3.5],
        label_inside: [3, 1.13],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
      },
      892: {
        front: [11, 11],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
        embroidery_wrist_left: [2, 3],
        embroidery_wrist_right: [2, 3],
      },
      943: {
        front: [13, 13],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_outside: [3, 3],
        embroidery_chest_left: [4, 4],
      },
      970: {
        front: [14, 14],
        back: [12, 16],
        sleeve_left: [3, 12],
        sleeve_right: [3, 12],
        label_outside: [2, 2],
        embroidery_chest_left: [4, 4],
      },
      482: {
        leg_front_left: [7, 8],
        leg_front_right: [7, 8],
        leg_back_left: [7, 8],
        leg_back_right: [7, 8],
        embroidery_corner_left: [4, 4],
        embroidery_corner_right: [4, 4],
      },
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
    // The first printed leg comes with the piece; each other leg adds its own price.
    assert.equal(includedLeg(["leg_front_left", "front"], [{ placement: "front" }, { placement: "leg_front_left" }]), undefined);
    assert.equal(placementExtraCents(houseBlank("jogger-court"), ["leg_front_left"]), 0);
    assert.equal(placementExtraCents(houseBlank("jogger-court"), ["leg_front_right"]), 0);
    assert.equal(placementExtraCents(houseBlank("jogger-court"), ["leg_front_left", "leg_back_left"]), 595);
    assert.equal(placementExtraCents(houseBlank("shorts-fleece"), ["leg_back_left", "leg_front_left"]), 595);
    assert.equal(
      placementExtraCents(houseBlank("jogger-court"), ["leg_front_left", "leg_front_right", "leg_back_left"]),
      595 * 2,
    );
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

  it("charges a piece printed and stitched its front's v2 list price (the shorts a leg's), and nothing else carries a mix charge", () => {
    assert.deepEqual(
      HOUSE_BLANKS.map((blank) => [blank.printfulId, blank.mixCents]),
      [
        [586, 675],
        [380, 675],
        [411, 675],
        [753, 595],
        [412, undefined],
        [367, undefined],
        [206, undefined],
        [266, undefined],
        [77, undefined],
        [252, undefined],
        [379, undefined],
        [917, 595],
        [892, 595],
        [943, 595],
        [970, 595],
        [482, 595],
      ],
    );
  });

  it("lists, for live mode until MIXED_LIVE flips, each spot's spots of the other technique", () => {
    const clashes = techniqueClashes(houseBlank("hoodie-pullover")!);
    const printed = ["front", "back", "sleeve_left", "sleeve_right", "label_inside", "label_outside"];
    for (const key of printed) assert.deepEqual(clashes[key], STITCHED_TOP, key);
    for (const key of STITCHED_TOP) assert.deepEqual(clashes[key], printed, key);
    assert.deepEqual(techniqueClashes(houseBlank("tee-heavy")!).embroidery_chest_left, ["front", "back", "sleeve_left", "sleeve_right", "label_outside"]);
    // Nothing to keep apart on a piece of one technique.
    for (const id of ["cap-dad", "beanie-cuffed", "cap-snapback", "cap-trucker", "hat-bucket", "jogger-court", "tote-corner"]) {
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

  it("offers the snapback, the retro trucker and the bucket hat, stitched, in Printful's colours", () => {
    const snap = houseBlank("cap-snapback")!;
    const trucker = houseBlank("cap-trucker")!;
    const bucket = houseBlank("hat-bucket")!;
    for (const blank of [snap, trucker, bucket]) {
      assert.equal(blank.technique, "embroidery");
      assert.deepEqual(blank.sizes, ["One size"]);
      for (const item of blank.placements) assert.equal(item.technique, "embroidery", item.placement);
      assert.ok(blank.placements.every((item) => !/dtf|addon/.test(item.placement)));
    }
    assert.equal(snap.printfulId, 77);
    assert.equal(snap.model, "Otto Cap 125-978");
    assert.equal(snap.shape, "snapback");
    assert.equal(snap.colors.length, 17);
    assert.deepEqual(
      snap.placements.map((item) => [item.placement, item.title, item.widthIn, item.heightIn, item.extraCents]),
      [
        ["embroidery_front", "Front", 5.5, 2, 0],
        ["embroidery_front_large", "Front, large", 6.3, 2.56, 350],
        ["embroidery_back", "Back", 2, 1, 350],
        ["embroidery_left", "Left side", 2, 1, 350],
        ["embroidery_right", "Right side", 2, 1, 350],
      ],
    );
    assert.deepEqual(snap.placements.find((item) => item.placement === "embroidery_front")?.conflicts, ["embroidery_front_large"]);
    assert.deepEqual(snap.placements.find((item) => item.placement === "embroidery_front_large")?.conflicts, ["embroidery_front"]);
    assert.equal(trucker.printfulId, 252);
    assert.equal(trucker.model, "Yupoong 6606");
    assert.equal(trucker.shape, "trucker");
    assert.equal(trucker.colors.length, 20);
    assert.deepEqual(
      trucker.placements.map((item) => [item.placement, item.title, item.widthIn, item.heightIn, item.extraCents]),
      [
        ["embroidery_front", "Front", 4, 1.75, 0],
        ["embroidery_front_large", "Front, large", 5.9, 2, 350],
      ],
    );
    assert.deepEqual(trucker.placements[0]?.conflicts, ["embroidery_front_large"]);
    assert.equal(bucket.printfulId, 379);
    assert.equal(bucket.model, "Big Accessories BX003");
    assert.equal(bucket.shape, "bucket");
    assert.equal(bucket.colors.length, 3);
    assert.deepEqual(
      bucket.placements.map((item) => [item.placement, item.title, item.widthIn, item.heightIn, item.extraCents, item.conflicts]),
      [["embroidery_front", "Front", 5.5, 2, 0, undefined]],
    );
    const row = (blank: typeof snap) =>
      blank.colors.map((item) => [item.code, item.hex, item.variants["One size"]!.id, item.variants["One size"]!.cents, item.variants["One size"]!.inStock]);
    // Public catalog variants, read 2026-12-12. Prices are the public list, not the discounted
    // figures, because the v2 list could not be read without a Printful key.
    assert.deepEqual(row(snap), [
      ["black", "#1a1616", 4468, 1734, true],
      ["white", "#ffffff", 4473, 1734, true],
      ["charcoal-gray", "#4d4f4c", 4474, 1734, true],
      ["kelly-green", "#018b3b", 4470, 1734, true],
      ["navy-blue", "#393150", 4469, 1734, true],
      ["red", "#c6142c", 4467, 1734, true],
      ["burgundy-maroon", "#501e29", 4569, 1734, true],
      ["aqua-blue-black-black", "#6fbdd3", 4574, 1734, true],
      ["black-charcoal-gray-charcoal-gray", "#4d4f4c", 4479, 1734, true],
      ["black-gray-gray", "#afadaa", 4477, 1734, true],
      ["black-red-red", "#c6142c", 4476, 1734, true],
      ["black-white-white", "#ffffff", 4478, 1734, true],
      ["gold-black-black", "#fbc15b", 4481, 1734, true],
      ["gray-black-black", "#afadaa", 4483, 1734, true],
      ["orange-black-black", "#cf532d", 4485, 1734, true],
      ["purple-black-black", "#443362", 4482, 1734, true],
      ["red-black-black", "#c6142c", 4475, 1734, true],
    ]);
    assert.deepEqual(row(trucker), [
      ["black", "#181818", 8747, 1356, true],
      ["white", "#ffffff", 8746, 1356, true],
      ["caramel", "#97622e", 20394, 1356, true],
      ["charcoal", "#3f3c38", 20390, 1356, true],
      ["cranberry", "#7e293b", 20395, 1356, true],
      ["dark-heather-gray", "#434344", 20391, 1356, true],
      ["evergreen", "#385e3d", 20393, 1356, true],
      ["khaki", "#b3a58e", 8752, 1356, true],
      ["navy", "#24303b", 8751, 1356, true],
      ["pink", "#dd7d9a", 8753, 1356, true],
      ["red", "#c6172f", 8754, 1356, true],
      ["silver", "#a4a4a3", 20392, 1356, true],
      ["black-white", "#ffffff", 8748, 1356, true],
      ["brown-khaki", "#4e3c32", 8749, 1356, true],
      ["charcoal-black", "#3f3c38", 16709, 1356, true],
      ["heather-grey-white", "#a4a3a3", 22454, 1356, true],
      ["heather-black", "#a4a3a3", 16710, 1356, true],
      ["moss-khaki", "#fcd18a", 8750, 1356, true],
      ["navy-white", "#24303b", 8755, 1356, true],
      ["rustic-orange-khaki", "#e55a31", 8756, 1356, true],
    ]);
    assert.deepEqual(row(bucket), [
      ["black", "#070707", 10735, 1662, true],
      ["white", "#ffffff", 10734, 1662, true],
      ["navy", "#1c2432", 10736, 1662, true],
    ]);
    assert.equal(printfulVariantFor("cap-snapback-black-one-size"), "4468");
    assert.equal(printfulVariantFor("cap-snapback-black-red-red-one-size"), "4476");
    assert.equal(printfulVariantFor("cap-trucker-navy-white-one-size"), "8755");
    assert.equal(printfulVariantFor("hat-bucket-navy-one-size"), "10736");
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

describe("the box tee, the three new hoodies and the fleece shorts", () => {
  const blank = (id: string) => houseBlank(id)!;
  type Colour = [code: string, name: string, hex: string, ids: number[], out?: string[]];
  // v2 catalog-variants and /availability (US), read 2026-12-12: black first (Pepper on the
  // garment-dyed hoodie), and the sizes Printful had out of stock.
  const COLOURS: Record<string, { sizes: string[]; dollars: number[]; colours: Colour[] }> = {
    "tee-box": {
      sizes: ["S", "M", "L", "XL", "2XL", "3XL", "4XL"],
      dollars: [17.8, 17.8, 17.8, 17.8, 19.8, 21.8, 23.8],
      colours: [
        ["black", "Black", "#0e0e0e", [23577, 23578, 23579, 23580, 23581, 23582, 23583]],
        [
          "navy-blazer",
          "Navy Blazer",
          "#1b2229",
          [23584, 23585, 23586, 23587, 23588, 23589, 23590],
        ],
        [
          "vintage-black",
          "Vintage Black",
          "#363533",
          [23591, 23592, 23593, 23594, 23595, 23596, 23597],
        ],
        [
          "vintage-white",
          "Vintage White",
          "#fff9f2",
          [23598, 23599, 23600, 23601, 23602, 23603, 23604],
          ["S", "M", "L", "XL"],
        ],
        ["white", "White", "#ffffff", [23605, 23606, 23607, 23608, 23609, 23610, 23611]],
      ],
    },
    "hoodie-oversized": {
      sizes: ["S", "M", "L", "XL", "2XL", "3XL"],
      dollars: [37.23, 37.23, 37.23, 37.23, 39.23, 41.23],
      colours: [
        ["black", "Black", "#0e0b0b", [22958, 22960, 22962, 22964, 22966, 22968]],
        ["true-royal", "True Royal", "#2353c4", [53802, 53805, 53808, 53811, 53814, 53817]],
        [
          "vintage-heather-grey",
          "Vintage Heather Grey",
          "#fff6e3",
          [53820, 53821, 53822, 53823, 53824, 53825],
        ],
        ["asphalt", "Asphalt", "#716b63", [22951, 22952, 22953, 22954, 22955, 22956]],
        [
          "athletic-heather",
          "Athletic Heather",
          "#f2f2f2",
          [22957, 22959, 22961, 22963, 22965, 22967],
        ],
        ["dust", "Dust", "#f4e7d6", [22969, 22971, 22973, 22975, 22977, 22979]],
        ["forest", "Forest", "#233c27", [22970, 22972, 22974, 22976, 22978, 22980]],
        ["maroon", "Maroon", "#621926", [22981, 22982, 22983, 22984, 22985, 22986]],
        ["navy", "Navy", "#24283c", [22987, 22988, 22989, 22990, 22991, 22992]],
        ["vintage-black", "Vintage Black", "#161816", [22993, 22994, 22995, 22996, 22997, 22998]],
        ["vintage-brown", "Vintage Brown", "#9e7551", [22999, 23000, 23001, 23002, 23003, 23004]],
        ["white", "White", "#ffffff", [23005, 23006, 23007, 23008, 23009, 23010]],
      ],
    },
    "hoodie-zip": {
      sizes: ["S", "M", "L", "XL", "2XL", "3XL"],
      dollars: [27.49, 27.49, 27.49, 27.49, 29.49, 31.49],
      colours: [
        ["black", "Black", "#1a1a1a", [24251, 24257, 24263, 24269, 24275, 25689]],
        ["burgundy", "Burgundy", "#8c2f39", [25701, 25702, 25703, 25704, 25705, 25706]],
        [
          "charcoal-heather",
          "Charcoal Heather",
          "#4b4844",
          [24252, 24258, 24264, 24270, 24276, 25690],
        ],
        [
          "heather-grey",
          "Heather Grey",
          "#cdcdcd",
          [24253, 24259, 24265, 24271, 24277, 25691],
          ["M"],
        ],
        ["navy", "Navy", "#2b3339", [24254, 24260, 24266, 24272, 24278, 25692]],
        [
          "oatmeal-heather",
          "Oatmeal Heather",
          "#f7f2eb",
          [24255, 24261, 24267, 24273, 24279, 25693],
        ],
        ["red", "Red", "#ec262d", [25707, 25708, 25709, 25710, 25711, 25712]],
        ["sandshell", "Sandshell", "#fff6e3", [25719, 25720, 25721, 25722, 25723, 25724], ["3XL"]],
        ["seafoam", "Seafoam", "#cde0cd", [25713, 25714, 25715, 25716, 25717, 25718], ["3XL"]],
        ["white", "White", "#ffffff", [25695, 25696, 25697, 25698, 25699, 25700]],
      ],
    },
    "hoodie-dyed": {
      sizes: ["S", "M", "L", "XL", "2XL", "3XL"],
      dollars: [40.75, 40.75, 40.75, 40.75, 42.75, 44.75],
      colours: [
        ["pepper", "Pepper", "#5c574f", [24850, 24851, 24852, 24853, 24854, 24855]],
        ["blue-jean", "Blue Jean", "#939dab", [24808, 24809, 24810, 24811, 24812, 24813]],
        ["blue-spruce", "Blue Spruce", "#5a7260", [24814, 24815, 24816, 24817, 24818, 24819]],
        ["crimson", "Crimson", "#c75b5b", [24820, 24821, 24822, 24823, 24824, 24825]],
        ["denim", "Denim", "#6c6e7a", [24826, 24827, 24828, 24829, 24830, 24831]],
        ["flo-blue", "Flo Blue", "#8695d4", [24832, 24833, 24834, 24835, 24836, 24837], ["M"]],
        ["grey", "Grey", "#9e9a96", [24838, 24839, 24840, 24841, 24842, 24843]],
        ["light-green", "Light Green", "#709875", [24844, 24845, 24846, 24847, 24848, 24849]],
        ["seafoam", "Seafoam", "#79b59f", [24856, 24857, 24858, 24859, 24860, 24861]],
        ["true-navy", "True Navy", "#2c334e", [24862, 24863, 24864, 24865, 24866, 24867]],
        ["white", "White", "#ffffff", [24868, 24869, 24870, 24871, 24872, 24873]],
      ],
    },
    "shorts-fleece": {
      sizes: ["S", "M", "L", "XL", "2XL"],
      dollars: [26.47, 26.47, 26.47, 26.47, 28.47],
      colours: [
        ["black", "Black", "#151515", [12444, 12445, 12446, 12447, 12448]],
        ["heather-grey", "Heather Grey", "#b9b9b9", [12449, 12450, 12451, 12452, 12453]],
        ["white", "White", "#ffffff", [12454, 12455, 12456, 12457, 12458]],
      ],
    },
  };

  it("are the last five, after the eight that were here, which are unchanged", () => {
    assert.deepEqual(
      HOUSE_BLANKS.slice(-5).map((item) => item.id),
      Object.keys(COLOURS),
    );
    // The first eight as main had them (67e8825), every figure, spot, colour and list.
    const before = createHash("sha256")
      .update(JSON.stringify(HOUSE_BLANKS.slice(0, 8)))
      .digest("hex");
    assert.equal(before, "9a34a33d36dd800dc074c6239426ee98ccad108c12d22a5eded58520175de1e1");
  });

  it("offer every Printful colour and size, with its variant id, list price and stock", () => {
    for (const [id, want] of Object.entries(COLOURS)) {
      const piece = blank(id);
      assert.deepEqual(piece.sizes, want.sizes, id);
      assert.deepEqual(
        piece.colors.map((item) => [item.code, item.name, item.hex]),
        want.colours.map(([code, name, hex]) => [code, name, hex]),
        id,
      );
      for (const [code, , , ids, out = []] of want.colours) {
        const variants = piece.colors.find((item) => item.code === code)!.variants;
        assert.deepEqual(
          variants,
          Object.fromEntries(
            want.sizes.map((size, index) => [
              size,
              {
                id: ids[index],
                cents: Math.round(want.dollars[index]! * 100),
                inStock: !out.includes(size),
              },
            ]),
          ),
          `${id} ${code}`,
        );
      }
    }
    const cents = (id: string, color: string, size: string) =>
      blank(id).colors.find((item) => item.code === color)!.variants[size]!.cents;
    expect([
      cents("tee-box", "black", "S"),
      cents("tee-box", "black", "4XL"),
      cents("hoodie-oversized", "black", "3XL"),
      cents("hoodie-zip", "black", "S"),
      cents("hoodie-dyed", "pepper", "2XL"),
      cents("shorts-fleece", "white", "2XL"),
    ]).toEqual([1780, 2380, 4123, 2749, 4275, 2847]);
    assert.equal(printfulVariantFor("hoodie-zip-black-s"), "24251");
    assert.equal(printfulVariantFor("hoodie-oversized-true-royal-3xl"), "53817");
    assert.equal(printfulVariantFor("shorts-fleece-heather-grey-2xl"), "12453");
  });

  it("list their spots in order, at Printful's sizes and list prices, with every clash two-way", () => {
    type Spot = [
      placement: string,
      title: string,
      cents: number,
      w: number,
      h: number,
      conflicts?: string[],
    ];
    const top = (front: [number, number], label: [number, number]): Spot[] => [
      ["front", "Front", 0, ...front, ["embroidery_chest_left"]],
      ["back", "Back", 595, 12, 16, ["label_outside"]],
      ["sleeve_left", "Left sleeve", 595, 3, 12],
      ["sleeve_right", "Right sleeve", 595, 3, 12],
      ["label_outside", "Outside label", 249, ...label, ["back"]],
      ["embroidery_chest_left", "Left chest (stitched)", 295, 4, 4, ["front"]],
    ];
    const want: Record<string, Spot[]> = {
      "tee-box": [
        ["front", "Front", 0, 12, 16, ["embroidery_chest_left"]],
        ["back", "Back", 595, 12, 16, ["label_outside"]],
        ["sleeve_left", "Left sleeve", 249, 4, 3.5],
        ["sleeve_right", "Right sleeve", 249, 4, 3.5],
        ["label_inside", "Inside label", 99, 3, 1.13, ["label_outside"]],
        ["label_outside", "Outside label", 249, 3, 3, ["back", "label_inside"]],
        ["embroidery_chest_left", "Left chest (stitched)", 295, 4, 4, ["front"]],
      ],
      "hoodie-oversized": [
        ["front", "Front", 0, 11, 11, ["embroidery_chest_left"]],
        ["back", "Back", 595, 12, 16, ["label_outside"]],
        [
          "sleeve_left",
          "Left sleeve",
          595,
          3,
          12,
          ["embroidery_wrist_left", "embroidery_wrist_right"],
        ],
        [
          "sleeve_right",
          "Right sleeve",
          595,
          3,
          12,
          ["embroidery_wrist_left", "embroidery_wrist_right"],
        ],
        ["label_outside", "Outside label", 249, 3, 3, ["back"]],
        ["embroidery_chest_left", "Left chest (stitched)", 295, 4, 4, ["front"]],
        [
          "embroidery_wrist_left",
          "Left wrist (stitched)",
          295,
          2,
          3,
          ["sleeve_left", "sleeve_right"],
        ],
        [
          "embroidery_wrist_right",
          "Right wrist (stitched)",
          295,
          2,
          3,
          ["sleeve_left", "sleeve_right"],
        ],
      ],
      "hoodie-zip": top([13, 13], [3, 3]),
      "hoodie-dyed": top([14, 14], [2, 2]),
      "shorts-fleece": [
        ["leg_front_left", "Left leg, front", 595, 7, 8],
        ["leg_front_right", "Right leg, front", 595, 7, 8],
        ["leg_back_left", "Left leg, back", 595, 7, 8],
        ["leg_back_right", "Right leg, back", 595, 7, 8],
        ["embroidery_corner_left", "Left corner (stitched)", 295, 4, 4],
        ["embroidery_corner_right", "Right corner (stitched)", 295, 4, 4],
      ],
    };
    for (const [id, spots] of Object.entries(want)) {
      const piece = blank(id);
      assert.equal(piece.technique, "dtg", id);
      assert.equal(piece.mixCents, 595, id);
      assert.deepEqual(
        piece.placements,
        spots.map(([placement, title, extraCents, widthIn, heightIn, conflicts]) => ({
          placement,
          title,
          extraCents,
          widthIn,
          heightIn,
          ...(conflicts ? { conflicts } : {}),
          ...(placement.startsWith("embroidery_") ? { technique: "embroidery" } : {}),
        })),
        id,
      );
    }
    assert.deepEqual(
      Object.keys(COLOURS).map((id) => [
        blank(id).name,
        blank(id).model,
        blank(id).type,
        blank(id).shape,
      ]),
      [
        ["Box Tee", "Cotton Heritage MC1087", "T-Shirt", "tee"],
        ["Oversized Hoodie", "Bella+Canvas 4719", "Hoodie", "hoodienocords"],
        ["Full-Zip Hoodie", "Lane Seven LS14003", "Zip Hoodie", "ziphoodie"],
        ["Garment-Dyed Hoodie", "Comfort Colors 1567", "Hoodie", "hoodie"],
        ["Fleece Shorts", "Independent Trading Co. IND20SRT", "Shorts", "shorts"],
      ],
    );
    // Live mode, until MIXED_LIVE: the shorts' legs and corners keep apart like any top's spots.
    assert.deepEqual(techniqueClashes(blank("shorts-fleece")).embroidery_corner_left, [
      "leg_front_left",
      "leg_front_right",
      "leg_back_left",
      "leg_back_right",
    ]);
  });

  it("never sell a stitched spot below what Printful charges for it", () => {
    // v2 /prices, list, 2026-12-12: the variant where embroidery costs the most over DTG, and
    // Printful's price for each stitched spot after the first.
    const printful = [
      { id: "tee-box", dtg: 1780, embroidery: 1988, extra: 295 },
      { id: "hoodie-oversized", dtg: 3723, embroidery: 3927, extra: 295 },
      { id: "hoodie-zip", dtg: 2749, embroidery: 2953, extra: 295 },
      { id: "hoodie-dyed", dtg: 4075, embroidery: 4279, extra: 295 },
      { id: "shorts-fleece", dtg: 2647, embroidery: 2647, extra: 295 },
    ];
    for (const item of printful) {
      const piece = blank(item.id);
      const stitched = piece.placements
        .filter((spot) => spot.technique === "embroidery")
        .map((spot) => spot.placement);
      for (let n = 1; n <= stitched.length; n += 1) {
        const ours = item.dtg + placementExtraCents(piece, stitched.slice(0, n));
        assert.ok(
          ours >= item.embroidery + item.extra * (n - 1),
          `${item.id} with ${n} stitched spots`,
        );
      }
    }
  });
});
