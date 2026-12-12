import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A golden log of everything the story card draws: every colour, font and call. Moving its
// colours and fonts into one place must leave the log the same.

const loads: string[] = [];

vi.mock("@/lib/qr", async (original) => ({
  ...(await original<typeof import("@/lib/qr")>()),
  loadImage: vi.fn(async (source: string) => {
    // The code arrives as a long data URL; its hash stands in for it.
    loads.push(
      source.startsWith("data:") ? `data:${createHash("sha256").update(source).digest("hex")}` : source,
    );
    return { naturalWidth: 100, naturalHeight: 100, width: 100, height: 100, kind: "image" };
  }),
}));

const { drawStoryCard } = await import("./story-card");
const { HOUSE_BRANDS } = await import("@/lib/brand/brand");
const { CHEY_KIT } = await import("@/lib/brand/kits/chey");

type Entry = (string | number | boolean | null | object)[];

/**
 * One line per entry. A long run of the same call (the grain is ten thousand dots) becomes
 * one line with its count and a hash, so the snapshot stays readable.
 */
function compact(log: Entry[]): string[] {
  const lines = log.map((entry) => JSON.stringify(entry));
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let end = i + 1;
    while (end < lines.length && log[end][0] === log[i][0] && log[i][0] !== "set") end += 1;
    if (end - i > 3) {
      const run = lines.slice(i, end).join("\n");
      out.push(`${String(log[i][0])} x${end - i} ${createHash("sha256").update(run).digest("hex")}`);
    } else out.push(...lines.slice(i, end));
    i = end;
  }
  return out;
}

function shown(value: unknown): string | number | boolean | null | object {
  if (value && typeof value === "object") {
    if ("kind" in value) return "[image]";
    if ("d" in value) return { path: (value as { d: string }).d };
  }
  return value as string | number | boolean | null;
}

function recorder() {
  const log: Entry[] = [];
  const context = new Proxy(
    {},
    {
      get(_target, key) {
        if (key === "measureText") return (text: string) => ({ width: text.length * 10 });
        return (...args: unknown[]) => {
          log.push([String(key), ...args.map(shown)]);
        };
      },
      set(_target, key, value) {
        log.push(["set", String(key), shown(value)]);
        return true;
      },
    },
  );
  const canvas = { width: 0, height: 0, getContext: () => context };
  return { log, canvas: canvas as unknown as HTMLCanvasElement };
}

beforeEach(() => {
  loads.length = 0;
  vi.stubGlobal(
    "Path2D",
    class {
      constructor(public d: string) {}
    },
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      load: vi.fn(async (spec: string) => {
        loads.push(`font ${spec}`);
        return [];
      }),
    },
  });
});

const base = {
  title: "Paid In Full",
  handle: "dre",
  detail: "Hoodie · Black",
  url: "https://shop.example.com/tag/paid-in-full-0f5c2a9e",
};

describe("story card golden log", () => {
  it("a piece with no brand", async () => {
    const { log, canvas } = recorder();
    const result = await drawStoryCard(canvas, { ...base, mockupUrl: "https://cdn.example.com/m.png" });
    expect({ result, loads: [...loads].sort(), log: compact(log) }).toMatchSnapshot();
  });

  it("a piece with a brand and no mark", async () => {
    const { log, canvas } = recorder();
    const result = await drawStoryCard(canvas, {
      ...base,
      handle: undefined,
      mockupUrl: null,
      brand: { name: "Blue Hour", mark: null, accent: "#2266ff" },
    });
    expect({ result, loads: [...loads].sort(), log: compact(log) }).toMatchSnapshot();
  });
});

describe("story card marks", () => {
  /** The draws of a picture at a given size, as [x, y, width, height]. */
  const draws = (log: Entry[], side: number) =>
    log.filter((entry) => entry[0] === "drawImage" && entry[4] === side && entry[5] === side);

  it("Chey's card shows her eye in the code and, with no picture, large on her wine tile", async () => {
    const { log, canvas } = recorder();
    const chey = HOUSE_BRANDS.find((house) => house.handle === CHEY_KIT.handle)!;
    const result = await drawStoryCard(canvas, { ...base, mockupUrl: null, brand: chey });
    expect(result.mockup).toBe(false);
    expect(loads).toContain(chey.mark);
    // The stand-in: a 480 tile in her ground, then her eye on it.
    const tile = log.findIndex((entry) => entry[0] === "fillRect" && entry[3] === 480 && entry[4] === 480);
    expect(log[tile - 1]).toEqual(["set", "fillStyle", chey.markGround]);
    expect(log[tile + 1]?.[0]).toBe("drawImage");
    // The code (336 across on the tag) and then the eye inside its tile.
    const code = log.findIndex((entry) => entry[0] === "drawImage" && entry[4] === 336);
    expect(log[code + 1]?.[0]).toBe("drawImage");
    expect(JSON.stringify(log)).not.toContain('"path"');
  });

  it("a name-only brand's card carries its monogram in the code and as the stand-in", async () => {
    const { log, canvas } = recorder();
    await drawStoryCard(canvas, {
      ...base,
      mockupUrl: null,
      brand: { name: "Blue Hour", mark: null, accent: "#2266ff" },
    });
    // Two pictures from data URLs: the code and the monogram. No masthead mark.
    expect(loads.filter((load) => load.startsWith("data:"))).toHaveLength(2);
    expect(draws(log, 480)).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain('"path"');
  });
});
