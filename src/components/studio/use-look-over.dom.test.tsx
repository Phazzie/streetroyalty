import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesignLayer } from "@/lib/pod/types";
import { lookFacts, useLookOver } from "./use-look-over";

/** Claude's answer is held until the test lets it go, so the piece can change while it waits. */
let answer: (value: unknown) => void = () => {};
vi.mock("@/lib/studio/look-over-api", () => ({
  lookOver: () => new Promise((resolve) => (answer = resolve)),
}));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: { id: "ada" }, isPending: false }),
}));
vi.mock("@/components/studio/piece-snapshot", () => ({ pieceSnapshot: async () => "data:image/jpeg;base64,AAAA" }));

const AREA = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };
const word = (text: string): DesignLayer => ({
  id: "w1",
  type: "text",
  text,
  font: "Anton",
  color: "#ffffff",
  x: 0.5,
  y: 0.35,
  scale: 1,
  rotation: 0,
});
const REPLY = {
  ok: true,
  verdict: "Reads well from across the street.",
  issues: [{ id: "eye:0:w1", kind: "eye", level: "warn", spot: "front", layer: "w1", title: "Spelling", say: "Check it.", by: "claude" }],
  listing: { name: "Night Shift", description: "Words on a black tee.", tags: ["tee"] },
  textLeft: 9,
};

function setup() {
  const applyListing = vi.fn();
  const props = (text: string, title: string) => ({
    blank: { product: { id: "tee", name: "Heavyweight Tee", type: "tee" }, variant: { id: "v1", color: "Black" } },
    check: {
      spotsChecked: [{ placement: "front", title: "Front", layers: [word(text)], area: AREA, seams: [] }],
      groundHex: "#1b1b1c",
      imageFacts: [],
      issues: [],
    },
    keep: { title, blurb: "", tags: [], applyListing },
  });
  const view = renderHook(({ text, title }) => useLookOver(props(text, title) as never), {
    initialProps: { text: "NIGHT SHIFT", title: "Night shift tee" },
  });
  return { ...view, applyListing };
}

async function lookAndAnswer(view: ReturnType<typeof setup>, change?: { text: string; title: string }) {
  let running: Promise<void> = Promise.resolve();
  await act(async () => {
    running = view.result.current.run();
    await Promise.resolve();
  });
  if (change) view.rerender(change);
  await act(async () => {
    answer(REPLY);
    await running;
  });
}

describe("Claude's look-over never lands on a piece that changed while it looked", () => {
  it("puts its finds and its listing on the piece when nothing changed", async () => {
    const view = setup();
    await lookAndAnswer(view);
    expect(view.applyListing).toHaveBeenCalledWith(REPLY.listing);
    expect(view.result.current.issues.map((issue) => issue.title)).toEqual(["Spelling"]);
    expect(view.result.current.verdict).toBe(REPLY.verdict);
    // The free checks passed, but Claude's find means the piece no longer reads as clean.
    expect(view.result.current.level).toBe("warn");
  });

  it("keeps the designer's own listing when they edited it while Claude looked", async () => {
    const view = setup();
    await lookAndAnswer(view, { text: "NIGHT SHIFT", title: "My own name" });
    expect(view.applyListing).not.toHaveBeenCalled();
    expect(view.result.current.note).toMatch(/so yours stays/);
    expect(view.result.current.looked).toBe(true);
  });

  it("sets the whole read aside when the design changed while Claude looked", async () => {
    const view = setup();
    await lookAndAnswer(view, { text: "DAY SHIFT", title: "Night shift tee" });
    expect(view.applyListing).not.toHaveBeenCalled();
    expect(view.result.current.issues).toEqual([]);
    expect(view.result.current.note).toMatch(/piece changed while Claude looked/);
  });
});

describe("the Claude meter after a look-over", () => {
  it("keeps the day and drops the asks-left words when the answer carries one", async () => {
    const view = setup();
    let running: Promise<void> = Promise.resolve();
    await act(async () => {
      running = view.result.current.run();
      await Promise.resolve();
    });
    await act(async () => {
      answer({
        ...REPLY,
        claudeDay: { spentUsd: 3.4, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" },
      });
      await running;
    });
    expect(view.result.current.claudeDay).toEqual({
      spentUsd: 3.4,
      ofUsd: 15,
      resetsAt: "2099-01-01T00:00:00.000Z",
    });
    expect(view.result.current.note).not.toMatch(/AI ask/);
  });

  it("still says how many asks are left when there is no day", async () => {
    const view = setup();
    await lookAndAnswer(view);
    expect(view.result.current.claudeDay).toBeNull();
    expect(view.result.current.note).toMatch(/9 AI asks left today/);
  });
});

describe("what Claude is told", () => {
  it("leaves hidden layers out, since they do not print", () => {
    const facts = lookFacts({
      piece: "Heavyweight Tee",
      color: "Black",
      title: "Night shift",
      spots: [
        { placement: "front", title: "Front", layers: [word("SHOWN"), { ...word("SECRET"), id: "w2", hidden: true }], area: AREA, seams: [] },
      ],
      images: [],
      found: [],
    });
    expect(JSON.stringify(facts)).not.toContain("SECRET");
    expect(facts.spots[0]?.layers.map((layer) => layer.id)).toEqual(["w1"]);
  });
});
