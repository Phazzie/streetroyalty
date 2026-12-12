import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { saveDesign, storePrintFile } from "./designs.server.ts";
import { designSpots, ownedDesign, record } from "./shared.server.ts";
import { parseLayers } from "./validate.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedUser } from "../../test/seed.ts";

const BADGE = {
  id: "shape-badge",
  type: "shape",
  shape: "badge",
  color: "#D4A017",
  stroke: "#111111",
  x: 0.5,
  y: 0.45,
  scale: 1.2,
  rotation: -8,
  opacity: 0.8,
};
const WORDS = { id: "text-top", type: "text", text: "CROWN", font: "Anton", color: "#ffffff", x: 0.5, y: 0.45, scale: 1, rotation: 0 };
const STAR = { id: "shape-star", type: "shape", shape: "star", color: "#ff2d95", x: 0.5, y: 0.5, scale: 0.6, rotation: 0, flipY: true };

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
});

describe("a piece with shapes", () => {
  it("saves and reads back the same layers, on the main spot and an extra one", async () => {
    const back = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const saved = await saveDesign("ada", {
      title: "Badge tee",
      productId: "tee-heavy",
      variantId: "tee-heavy-black-m",
      placement: "front",
      // The badge sits under the words.
      layers: [BADGE, WORDS],
      printFile: pngDataUrl(1800, 2400),
      spots: [{ placement: "back", layers: [STAR], printFileId: back }],
    });
    const sql = await getSql();
    const row = await ownedDesign(sql, "ada", saved.id);
    expect(row).not.toBeNull();
    const main = parseLayers([BADGE, WORDS]);
    expect(main[0]).toMatchObject({ type: "shape", shape: "badge", color: "#d4a017", stroke: "#111111" });
    expect(record(row!).layers).toEqual(main);
    const spots = designSpots(row!);
    expect(spots.map((spot) => spot.placement)).toEqual(["front", "back"]);
    expect(spots[0]?.layers).toEqual(main);
    expect(spots[1]?.layers).toEqual(parseLayers([STAR]));
  });
});
