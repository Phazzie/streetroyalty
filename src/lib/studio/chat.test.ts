import { contrastRatio } from "../contrast.ts";
import { HOUSE_BLANKS } from "../pod/house-blanks.ts";
import { describe, expect, it } from "vitest";
import type { DesignLayer } from "../pod/types.ts";
import {
  applyOps,
  cleanContext,
  inksFor,
  localAnswer,
  matchFont,
  matchGarmentColor,
  parseAnswer,
  resolveWordRefs,
  stampKey,
  stampsFor,
  stampsNeeded,
  systemPrompt,
  turnPrompt,
  workedExampleFor,
  type Canvas,
  type ChatOp,
  type LocalDesign,
} from "./chat.ts";
import { WARN_CONTRAST } from "./preflight.ts";
import { parseLayers } from "./validate.ts";

const text = (id: string, extra: Partial<Extract<DesignLayer, { type: "text" }>> = {}): DesignLayer => ({
  id,
  type: "text",
  text: "KING",
  font: "Archivo Black",
  color: "#ffffff",
  x: 0.5,
  y: 0.3,
  scale: 1,
  rotation: 0,
  ...extra,
});

const canvas = (spots: Record<string, DesignLayer[]>, placement = "front", selected = ""): Canvas => ({ placement, spots, selected });

let counter = 0;
const options = (extra: Partial<Parameters<typeof applyOps>[2]> = {}) => ({
  placements: ["front", "back", "sleeve_left", "sleeve_right"],
  stamps: {},
  newId: (kind: string) => `${kind}-${++counter}`,
  ...extra,
});

const HOODIE_COLORS = [
  { name: "Black", hex: "#080808" },
  { name: "Bone", hex: "#f5e8ce" },
  { name: "Forest Green", hex: "#335231" },
];

const design = (spots: Record<string, DesignLayer[]>, selected = ""): LocalDesign => ({
  canvas: canvas(spots, "front", selected),
  blank: { id: "hoodie-pullover", name: "Premium Pullover Hoodie", type: "Hoodie" },
  blanks: [
    { id: "tee-heavy", name: "Heavyweight Tee", type: "T-Shirt" },
    { id: "hoodie-pullover", name: "Premium Pullover Hoodie", type: "Hoodie" },
    { id: "crew-sweat", name: "Premium Crewneck", type: "Sweatshirt" },
  ],
  colors: HOODIE_COLORS,
});

describe("reading the model's answer", () => {
  it("keeps good edits, drops broken ones, and clamps numbers", () => {
    const answer = parseAnswer(
      'Sure! {"reply":"Red and bigger.","ops":[{"op":"edit","layer":"t1","color":"red","scale":9},{"op":"teleport"},{"op":"edit","layer":""},{"op":"add_text","spot":"back","text":"  CHI  ","font":"big shoulders","arc":400}]}',
    );
    expect(answer?.reply).toBe("Red and bigger.");
    expect(answer?.ops).toEqual([
      { op: "edit", layer: "t1", color: "#e11d2e", scale: 3 },
      { op: "add_text", spot: "back", text: "CHI", font: "Big Shoulders Display", arc: 120 },
    ]);
  });

  it("lets through at most one paid picture a turn", () => {
    const answer = parseAnswer(
      JSON.stringify({ reply: "Two?", ops: [{ op: "make_art", idea: "a lion" }, { op: "make_art", idea: "a rose", style: "nope" }] }),
    );
    expect(answer?.ops).toEqual([{ op: "make_art", idea: "a lion", style: "ink" }]);
  });

  it("refuses an unknown stamp and anything that isn't JSON", () => {
    expect(parseAnswer('{"reply":"","ops":[{"op":"add_stamp","stamp":"eiffel-tower"}]}')).toBeNull();
    expect(parseAnswer("I made it red for you")).toBeNull();
  });
});

describe("applying edits", () => {
  it("edits, nudges and restacks across spots, leaving the rest alone", () => {
    const start = canvas({ front: [text("a"), text("b", { text: "QUEEN" })], back: [text("c")] }, "front", "b");
    const ops: ChatOp[] = [
      { op: "edit", layer: "selected", color: "#e0182d", stroke: "#ffffff" },
      { op: "nudge", layer: "c", dy: -0.1, grow: 1.5, turn: 190 },
      { op: "stack", layer: "a", to: "front" },
    ];
    const { canvas: out, changed, skipped } = applyOps(start, ops, options());
    expect(changed).toBe(3);
    expect(skipped).toEqual([]);
    expect(out.spots.front?.map((layer) => layer.id)).toEqual(["b", "a"]);
    expect(out.spots.front?.[0]).toMatchObject({ color: "#e0182d", stroke: "#ffffff", text: "QUEEN" });
    expect(out.spots.back?.[0]).toMatchObject({ y: 0.2, scale: 1.5, rotation: -170 });
    expect(start.spots.front?.[0]?.id).toBe("a");
  });

  it("never moves, resizes or turns a locked layer, but still changes its look", () => {
    const start = canvas({ front: [text("a", { locked: true }), text("b")] }, "front", "a");
    const { canvas: out, changed, skipped } = applyOps(
      start,
      [
        { op: "nudge", layer: "a", dx: 0.2, grow: 2 },
        { op: "edit", layer: "a", x: 0.5, y: 0.5 },
        { op: "edit", layer: "a", scale: 2, color: "#e0182d" },
        { op: "nudge", layer: "b", dx: 0.1 },
      ],
      options(),
    );
    expect(out.spots.front?.[0]).toMatchObject({ x: start.spots.front?.[0]?.x, y: start.spots.front?.[0]?.y, scale: 1, color: "#e0182d" });
    expect(out.spots.front?.[1]?.x).not.toBe(start.spots.front?.[1]?.x);
    expect(changed).toBe(2);
    expect(skipped).toHaveLength(3);
    expect(skipped[0]).toMatch(/locked/);
  });

  it("turns outline-only type and a sticker outline into one or the other, never both", () => {
    const start = canvas({ front: [text("a", { stroke: "#ffffff" })] });
    const out = applyOps(start, [{ op: "edit", layer: "a", outline: true }], options()).canvas;
    expect(out.spots.front?.[0]).toMatchObject({ outline: true });
    expect(out.spots.front?.[0]).not.toHaveProperty("stroke");
  });

  it("adds stamps only when drawn, honours the layer limit and unknown spots", () => {
    const full = Array.from({ length: 8 }, (_, index) => text(`t${index}`));
    const key = stampKey("chicago-skyline", "#e0182d");
    const result = applyOps(
      canvas({ front: full }),
      [
        { op: "add_text", text: "NINE" },
        { op: "add_stamp", spot: "back", stamp: "chicago-skyline", color: "#e0182d", scale: 1.8 },
        { op: "add_stamp", spot: "hood", stamp: "chicago-star", color: "#e0182d" },
      ],
      options({ stamps: { [key]: "data:image/png;base64,AAAA" } }),
    );
    expect(result.canvas.spots.front).toHaveLength(8);
    expect(result.canvas.spots.back?.[0]).toMatchObject({ type: "image", scale: 1.8, src: "data:image/png;base64,AAAA" });
    expect(result.skipped.join(" ")).toMatch(/eight layers/);
    expect(result.skipped.join(" ")).toMatch(/no hood/);
  });

  it("matches loose spot names and moves the screen", () => {
    const out = applyOps(canvas({ front: [] }), [{ op: "add_text", spot: "left sleeve", text: "CHI" }, { op: "show_spot", spot: "Left-Sleeve" }], options()).canvas;
    expect(out.placement).toBe("sleeve_left");
    expect(out.spots.sleeve_left?.[0]).toMatchObject({ text: "CHI" });
  });

  it("makes layers the server will still accept", () => {
    const out = applyOps(
      canvas({ front: [] }),
      [{ op: "add_text", text: "CHEY", font: "Big Shoulders Display", color: "#e0182d", tracking: 0.04, scale: 2.4, stroke: "#f2ece4" }],
      options(),
    ).canvas;
    expect(parseLayers(out.spots.front)).toEqual(out.spots.front);
  });
});

describe("the no-AI reader", () => {
  const front = { front: [text("a"), text("b", { text: "CHEY" })] };

  it("colours, sizes and moves the selected text", () => {
    const answer = localAnswer("make the text red, bigger and move it up", design(front, "a"));
    expect(answer?.ops).toEqual([
      { op: "edit", layer: "a", color: "#e11d2e" },
      { op: "nudge", layer: "a", grow: 1.25, dy: -0.07 },
    ]);
  });

  it("falls back to the newest text when nothing is selected", () => {
    expect(localAnswer("old english font", design(front))?.ops).toEqual([{ op: "edit", layer: "b", font: "UnifrakturCook" }]);
  });

  it("changes the garment, not the text, when the garment is named", () => {
    expect(localAnswer("make the hoodie bone", design(front))?.ops).toEqual([{ op: "set_color", color: "Bone" }]);
    expect(localAnswer("put it on a black crewneck", design(front))?.ops).toEqual([
      { op: "set_blank", blank: "crew-sweat" },
      { op: "set_color", color: "Black" },
    ]);
  });

  it("writes new words where asked", () => {
    const words = localAnswer('add "CHI TOWN" on the back', design(front));
    expect(words?.ops[0]).toMatchObject({ op: "add_text", spot: "back", text: "CHI TOWN" });
  });

  it("draws the skyline where asked when the kit offers it", () => {
    const stamps = stampsFor({ id: "chey-society" }).map((stamp) => stamp.id);
    const sky = localAnswer("put the Chicago skyline on the back in red", { ...design(front), stamps });
    expect(sky?.ops).toEqual([
      { op: "add_stamp", spot: "back", stamp: "chicago-skyline", color: "#e11d2e", y: 0.42, scale: 1.7 },
      { op: "show_spot", spot: "back" },
    ]);
  });

  it("puts no stamp on for a kit without stamps, and still reads the rest of the ask", () => {
    const sky = localAnswer("put the Chicago skyline on the back in red", design(front));
    expect(sky?.ops.some((op) => op.op === "add_stamp")).toBe(false);
    // The red was for the skyline, so the words on the front keep their colour.
    expect(sky?.ops.some((op) => op.op === "edit")).toBe(false);
    expect(localAnswer("a red star", design(front, "a"))).toBeNull();
    expect(sky?.reply).not.toMatch(/chicago|skyline|\bstar\b/i);
    expect(localAnswer("add a star", { ...design(front), stamps: [] })).toBeNull();
    const rest = localAnswer('a star and "NO DAYS OFF" in red on the back', design(front));
    expect(rest?.ops).toEqual([
      { op: "add_text", spot: "back", text: "NO DAYS OFF", color: "#e11d2e" },
      { op: "show_spot", spot: "back" },
    ]);
  });

  it("says nothing when it does not understand", () => {
    expect(localAnswer("make it look like a summer in Lisbon", design(front))).toBeNull();
  });
});

describe("the Chey Society example", () => {
  it("builds a printable hoodie front, back and sleeve through the same edits", () => {
    const turns = workedExampleFor({ id: "chey-society" })!.turns("hoodie-pullover");
    let state = canvas({ front: [text("starter", { text: "STREET ROYALTY" })] });
    const stamps: Record<string, string> = {};
    for (const turn of turns) {
      for (const need of stampsNeeded(turn.ops)) stamps[stampKey(need.stamp, need.color)] = "data:image/png;base64,AAAA";
    }
    for (const turn of turns) {
      const result = applyOps(state, resolveWordRefs(turn.ops, state), options({ stamps }));
      expect(result.skipped).toEqual([]);
      state = result.canvas;
    }
    expect(state.placement).toBe("front");
    expect(state.spots.front?.map((layer) => (layer.type === "text" ? layer.text : "art"))).toEqual(["CHEY", "SOCIETY"]);
    expect(state.spots.front?.[0]).toMatchObject({ font: "Big Shoulders Display", color: "#e0182d", stroke: "#f2ece4" });
    expect(state.spots.back).toHaveLength(3);
    expect(state.spots.sleeve_left).toHaveLength(1);
    for (const list of Object.values(state.spots)) expect(parseLayers(list)).toEqual(list);
  });
});

describe("what the model is told", () => {
  it("cleans what the browser sends and keeps the prompt bounded", () => {
    const context = cleanContext({
      blank: { id: "hoodie-pullover", name: "Hoodie", type: "Hoodie" },
      blanks: "nope",
      colors: ["Black", "Bone"],
      placement: "front",
      spots: [{ placement: "front", title: "Front" }, { title: "no key" }],
      selected: "a",
      layers: { front: [{ id: "a", kind: "text", text: "x".repeat(500), x: 7, font: "Comic Sans", color: "blue" }, "junk"] },
    });
    expect(context?.spots).toHaveLength(1);
    expect(context?.layers.front?.[0]).toMatchObject({ x: 1, font: "Archivo Black", color: "#2563eb" });
    expect(context?.layers.front?.[0]?.text).toHaveLength(200);
    const prompt = turnPrompt(context!, "make it red");
    expect(prompt).toContain("Garment colours for this blank: Black, Bone.");
    expect(systemPrompt({ id: "chey-society" })).toContain("chicago-skyline");
    expect(systemPrompt()).not.toContain("add_stamp");
    expect(cleanContext({ blank: {} })).toBeNull();
  });

  it("keeps a stamp from the model only when the designer's kit offers it", () => {
    const raw = JSON.stringify({
      reply: "Star on.",
      ops: [
        { op: "add_stamp", spot: "back", stamp: "chicago-star", color: "#e0182d" },
        { op: "add_text", text: "HI" },
      ],
    });
    expect(parseAnswer(raw)?.ops).toEqual([{ op: "add_text", text: "HI" }]);
    expect(parseAnswer(raw, { id: "" })?.ops.map((op) => op.op)).toEqual(["add_text"]);
    expect(parseAnswer(raw, { id: "chey-society" })?.ops).toEqual([
      { op: "add_stamp", spot: "back", stamp: "chicago-star", color: "#e0182d" },
      { op: "add_text", text: "HI" },
    ]);
  });

  it("matches fonts and garment colours loosely but only from real lists", () => {
    expect(matchFont("Chicago")).toBe("Big Shoulders Display");
    expect(matchFont("comic sans")).toBeUndefined();
    expect(matchGarmentColor("forest green", HOODIE_COLORS)?.name).toBe("Forest Green");
    expect(matchGarmentColor("purple", HOODIE_COLORS)).toBeNull();
  });
});

describe("asking for an idea with no AI", () => {
  it("offers a whole front made of real, printable layers", () => {
    const start: LocalDesign = {
      canvas: canvas({ front: [text("a")] }),
      blank: { id: "tee-heavy", name: "Heavyweight Tee", type: "T-Shirt" },
      blanks: [],
      colors: [],
    };
    const answer = localAnswer("give me an idea", start);
    expect(answer?.reply).toMatch(/^For your Heavyweight Tee: /);
    const stamps: Record<string, string> = {};
    for (const need of stampsNeeded(answer!.ops)) stamps[stampKey(need.stamp, need.color)] = "data:image/png;base64,AAAA";
    const out = applyOps(start.canvas, answer!.ops, options({ stamps }));
    expect(out.skipped).toEqual([]);
    expect(out.canvas.spots.front!.length).toBeGreaterThan(0);
    expect(out.canvas.spots.front!.some((layer) => layer.id === "a")).toBe(false);
    expect(parseLayers(out.canvas.spots.front)).toEqual(out.canvas.spots.front);
  });

  it("offers only words, never a stamp or Chicago, to a kit without stamps", () => {
    for (let count = 0; count < 6; count += 1) {
      const answer = localAnswer("give me an idea", {
        canvas: canvas({ front: Array.from({ length: count }, (_, index) => text(`l${index}`)) }),
        blank: { id: "71", name: "Softstyle Tee", type: "T-Shirt" },
        blanks: [],
        colors: [],
        color: { name: "Black", hex: "#0c0c0c" },
      });
      expect(answer?.ops.some((op) => op.op === "add_stamp")).toBe(false);
      expect(answer?.ops.filter((op) => op.op === "add_text").length).toBeGreaterThan(0);
      expect(answer?.reply).not.toMatch(/chicago|\bskyline\b|\bstar\b/i);
    }
  });

  it("names the piece and inks every idea to read on the garment colour", () => {
    for (const [name, hex] of [
      ["White", "#ffffff"],
      ["Black", "#0c0c0c"],
      ["Red", "#d0021b"],
      ["Athletic Heather", "#c9c9c9"],
      ["Sport Grey", "#9b969c"],
    ] as const) {
      for (let turn = 0; turn < 6; turn += 1) {
        const count = turn % 3;
        const layers = Array.from({ length: count }, (_, index) => text(`l${index}`));
        const answer = localAnswer("give me an idea", {
          canvas: canvas({ front: layers }),
          blank: { id: "71", name: "Softstyle Tee", type: "T-Shirt" },
          blanks: [],
          colors: [],
          color: { name, hex },
          // With and without Chey Society's stamps.
          stamps: turn < 3 ? [] : stampsFor({ id: "chey-society" }).map((stamp) => stamp.id),
        });
        expect(answer?.reply.startsWith(`For your ${name} Softstyle Tee: `)).toBe(true);
        for (const op of answer!.ops) {
          if (op.op !== "add_text" && op.op !== "add_stamp") continue;
          expect(contrastRatio(op.color!, hex), `${op.op} ${op.color} on ${name}`).toBeGreaterThanOrEqual(2.5);
        }
      }
    }
  });
});

describe("the main ink of an idea", () => {
  it("is whichever of black and white stands out more, so mid greys get black", () => {
    expect(inksFor("#9b969c").main).toBe("#141018");
    expect(inksFor("#ffffff").main).toBe("#141018");
    expect(inksFor("#0c0c0c").main).toBe("#ffffff");
    expect(inksFor("#1f3a93").main).toBe("#ffffff");
    expect(contrastRatio(inksFor("#9b969c").main, "#9b969c")).toBeGreaterThan(5);
  });

  it("reads on every house garment colour, by the design check's own measure", () => {
    // Pepper and Military Green used to get black words at 2.3 to 1, which the check
    // flagged as disappearing; its fix button then picked the same black.
    expect(inksFor("#514f4c").main).toBe("#ffffff");
    expect(inksFor("#5c4f32").main).toBe("#ffffff");
    for (const blank of HOUSE_BLANKS) {
      for (const color of blank.colors) {
        const ink = inksFor(color.hex);
        expect(contrastRatio(ink.main, color.hex), `${blank.id} ${color.name} main`).toBeGreaterThanOrEqual(WARN_CONTRAST);
        expect(contrastRatio(ink.pop, color.hex), `${blank.id} ${color.name} pop`).toBeGreaterThanOrEqual(WARN_CONTRAST);
      }
    }
  });
});

