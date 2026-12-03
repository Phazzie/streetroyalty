import { describe, expect, it } from "vitest";
import {
  cleanListing,
  cleanTags,
  localListing,
  lookOverPrompt,
  lookOverSystemPrompt,
  MAX_EYE_ISSUES,
  parseLookOver,
  pieceWord,
} from "./look-over.ts";

const known = { layers: new Map([["w1", "front"], ["p1", "back"]]), firstSpot: "front" };

describe("Claude's look over a piece", () => {
  it("keeps the instructions fixed so they are cached, and sends only the facts", () => {
    expect(lookOverSystemPrompt()).toBe(lookOverSystemPrompt());
    expect(lookOverSystemPrompt()).toMatch(/Do not repeat those/);
    const prompt = JSON.parse(
      lookOverPrompt({ piece: "Heavy Tee", color: "Black", title: "Night shift", spots: [], found: ["Words disappear"] }),
    );
    expect(prompt).toEqual({
      piece: "Heavy Tee",
      garment_colour: "Black",
      maker_name_for_it: "Night shift",
      spots: [],
      already_found: ["Words disappear"],
    });
  });

  it("reads what it saw, each on its own spot, with a fix only from the allowed edits", () => {
    const raw = `Here you go:
    {"verdict":"Strong front, but the logo has a white box.",
     "issues":[
       {"layer":"p1","title":"White box behind the logo","say":"The logo's white backdrop will print as a square on the black hoodie.","fix":{"label":"Take it off","ops":[{"op":"remove","layer":"p1"}]}},
       {"layer":"w1","title":"Spelling","say":"NIGHT SHFIT looks misspelled.","fix":{"label":"Fix the spelling","ops":[{"op":"edit","layer":"w1","text":"NIGHT SHIFT"},{"op":"make_art","idea":"a moon"},{"op":"set_blank","blank":"x"},{"op":"set_color","color":"white"}]}},
       {"layer":"ghost","title":"Lost","say":"A layer that isn't there."},
       {"title":"Sits low","say":"Everything sits a little low for a tee."}
     ],
     "listing":{"name":"Night Shift","description":"White block letters on a heavy black tee.","tags":["Tee","#black","night shift","tee"]}}`;
    const look = parseLookOver(raw, known);
    expect(look?.verdict).toBe("Strong front, but the logo has a white box.");
    expect(look?.issues.map((issue) => [issue.spot, issue.layer, issue.by, issue.level])).toEqual([
      ["back", "p1", "claude", "warn"],
      ["front", "w1", "claude", "warn"],
      ["front", undefined, "claude", "warn"],
    ]);
    // Paid art, blank swaps and garment colours (which Undo can't put back) never ride along on a fix.
    expect(look?.issues[1]?.fix?.ops).toEqual([{ op: "edit", layer: "w1", text: "NIGHT SHIFT" }]);
    expect(look?.issues[2]?.fix).toBeUndefined();
    expect(look?.listing).toEqual({
      name: "Night Shift",
      description: "White block letters on a heavy black tee.",
      tags: ["tee", "black", "night shift"],
    });
  });

  it("keeps at most four of its finds, and refuses an answer with no JSON", () => {
    const issues = Array.from({ length: 9 }, (_, index) => ({ title: `Thing ${index}`, say: "Something." }));
    expect(parseLookOver(JSON.stringify({ issues }), known)?.issues).toHaveLength(MAX_EYE_ISSUES);
    expect(parseLookOver("Looks great!", known)).toBeNull();
    expect(parseLookOver("{}", known)).toBeNull();
  });
});

describe("the listing", () => {
  it("cleans names, descriptions and tags to what the shop stores", () => {
    expect(cleanListing({ name: "x" })).toBeNull();
    const long = cleanListing({ name: "A".repeat(90), description: "B ".repeat(300), tags: "One, two,  #Three , one" });
    expect(long?.name).toHaveLength(60);
    expect(long?.description.length).toBeLessThanOrEqual(280);
    expect(long?.tags).toEqual(["one", "two", "three"]);
    expect(cleanTags(Array.from({ length: 20 }, (_, index) => `tag${index}`))).toHaveLength(8);
    expect(cleanTags(["<script>", "fire 🔥"])).toEqual(["script", "fire"]);
  });

  it("writes a plain one from what is on the piece, with no AI", () => {
    const listing = localListing({
      title: "Night shift tee",
      piece: "Heavyweight Tee",
      color: "Black",
      words: ["NO DAYS OFF"],
      spots: ["Front", "Back"],
    });
    expect(listing).toEqual({
      name: "Night shift tee",
      description: '"NO DAYS OFF" printed on the front and back of a black tee. Made to order, just for you.',
      tags: ["tee", "black", "days", "off", "streetwear"],
    });
    expect(localListing({ title: "", piece: "Pullover Hoodie", color: "", words: [], spots: [] }).description).toBe(
      "An original design printed on the front of a hoodie. Made to order, just for you.",
    );
    expect(pieceWord("Fleece Sweatpants")).toBe("joggers");
    expect(pieceWord("Crewneck Sweatshirt")).toBe("sweatshirt");
  });
});
