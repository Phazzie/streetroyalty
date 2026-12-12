import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHEY_MAKER, LABEL_MAKER } from "../label/launch.ts";
import {
  HOUSE_KITS,
  houseKitForHandle,
  houseKitForMaker,
  isHouseMaker,
  isHouseShop,
} from "./house.ts";
import { parseKit } from "./kit.ts";
import { CHEY_KIT } from "./kits/chey.ts";
import { PLATFORM_KIT } from "./kits/platform.ts";

describe("the house kits", () => {
  it("are the site's kit and Chey Society's, each reading unchanged as a house kit", () => {
    expect(HOUSE_KITS).toStrictEqual([PLATFORM_KIT, CHEY_KIT]);
    for (const kit of HOUSE_KITS) expect(parseKit(kit, "house")).toStrictEqual(kit);
  });

  it("give the site's kit the label's maker id, written out so the shell never loads the launch list", () => {
    expect(PLATFORM_KIT.house.makerId).toBe(LABEL_MAKER.id);
    const file = readFileSync(new URL("./kits/platform.ts", import.meta.url), "utf8");
    expect(file).not.toMatch(/from\s+["'][^"']*label\//);
  });

  it("find a maker's kit by id, and nobody else's", () => {
    expect(houseKitForMaker(CHEY_MAKER.id)).toBe(CHEY_KIT);
    expect(houseKitForMaker(LABEL_MAKER.id)).toBe(PLATFORM_KIT);
    expect(houseKitForMaker("ada")).toBeNull();
    expect(houseKitForMaker("")).toBeNull();
  });

  it("find a shop by handle in any case, and the site has no handle to find", () => {
    expect(houseKitForHandle(" CheySociety ")).toBe(CHEY_KIT);
    expect(houseKitForHandle("streetroyalty")).toBeNull();
    expect(houseKitForHandle("")).toBeNull();
    expect(houseKitForHandle("someone")).toBeNull();
  });

  it("make the label and Chey house makers, and no one else", () => {
    expect(isHouseMaker(LABEL_MAKER.id)).toBe(true);
    expect(isHouseMaker(CHEY_MAKER.id)).toBe(true);
    expect(isHouseMaker("ada")).toBe(false);
    expect(isHouseMaker("chey-society")).toBe(false);
  });

  it("count only Chey as a shop: the site's kit has no handle", () => {
    expect(HOUSE_KITS.filter(isHouseShop)).toStrictEqual([CHEY_KIT]);
  });
});
