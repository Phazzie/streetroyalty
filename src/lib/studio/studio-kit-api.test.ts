import { beforeEach, describe, expect, it, vi } from "vitest";
import { shelves } from "../pod/piece-cards.ts";

/**
 * The server functions that use the studio kit, run with a stand-in for TanStack's
 * server-function builder: the signed-in user arrives in `context` the way authMiddleware
 * puts it there, and the model call is a spy. The kit always comes from the server's own
 * lookup of that user, never from anything the browser sent.
 */

type Call = { data?: unknown; userId: string };
type Fake = (call: Call) => Promise<unknown>;

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let check = (input: unknown) => input;
    const builder = {
      middleware: () => builder,
      validator: (fn: typeof check) => {
        check = fn;
        return builder;
      },
      handler:
        (fn: (args: { data: unknown; context: { userId: string } }) => unknown) =>
        (call: Call) =>
          fn({ data: check(call.data), context: { userId: call.userId } }),
    };
    return builder;
  },
}));
vi.mock("../auth/middleware.ts", () => ({ authMiddleware: {} }));

const spy = vi.hoisted(() => ({
  studioKitFor: vi.fn(),
  thinkChat: vi.fn(),
  giveBack: vi.fn(),
  admit: vi.fn(),
}));
vi.mock("./studio-kit.server.ts", () => ({ studioKitFor: spy.studioKitFor }));
vi.mock("../ai/brain.server.ts", () => ({ thinkChat: spy.thinkChat }));
vi.mock("../ai/guard.server.ts", () => ({
  admit: spy.admit,
  remaining: async () => 5,
  providerReady: () => true,
  giveBack: spy.giveBack,
}));
const catalog = vi.hoisted(() => ({ empty: false }));
vi.mock("../pod/catalog.server.ts", () => ({ listPieces: async () => [] }));
vi.mock("../pod/piece-cards.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pod/piece-cards.ts")>();
  return {
    ...actual,
    shelves: (...args: Parameters<typeof actual.shelves>) => (catalog.empty ? [] : actual.shelves(...args)),
  };
});

const { designChat } = await import("../ai/design-chat.ts");
const { ideaCards } = await import("./ideas-api.ts");
const { myStudioKit } = await import("./studio-kit-api.ts");

const CHEY = { id: "chey-society", name: "Chey Society" };
const OTHER = { id: "", name: "Moth & Rust" };

// What a browser might try to slip in. None of it may count.
const forged = { kit: CHEY, userId: "label-chey-society" };

const chatData = {
  ...forged,
  message: "put the star on the back",
  context: {
    blank: { id: "hoodie-pullover", name: "Hoodie", type: "Hoodie" },
    spots: [{ placement: "back", title: "Back" }],
    placement: "back",
  },
};

const chatRaw = JSON.stringify({
  reply: "Star on the back.",
  ops: [
    { op: "add_stamp", spot: "back", stamp: "chicago-star", color: "#e0182d" },
    { op: "add_text", spot: "back", text: "HI" },
  ],
});

beforeEach(() => {
  catalog.empty = false;
  spy.studioKitFor.mockReset();
  spy.thinkChat.mockReset();
  spy.giveBack.mockReset();
  spy.admit.mockReset().mockResolvedValue("ok");
});

const systemSent = () => String(spy.thinkChat.mock.calls[0]?.[0] ?? "");

describe("the design chat", () => {
  it("offers and keeps Chey Society's stamps for her designer", async () => {
    spy.studioKitFor.mockResolvedValue(CHEY);
    spy.thinkChat.mockResolvedValue({ thought: { raw: chatRaw, by: "claude" }, billed: true });
    const result = (await (designChat as unknown as Fake)({ data: chatData, userId: "cheyenne" })) as {
      ops: { op: string }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("cheyenne", { name: false });
    expect(systemSent()).toContain("chicago-skyline");
    expect(result.ops.map((op) => op.op)).toEqual(["add_stamp", "add_text"]);
  });

  it("offers no stamp to anyone else and drops one the model names anyway", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ thought: { raw: chatRaw, by: "claude" }, billed: true });
    const result = (await (designChat as unknown as Fake)({ data: chatData, userId: "ada" })) as {
      ops: { op: string }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("ada", { name: false });
    expect(systemSent()).not.toContain("add_stamp");
    expect(result.ops.map((op) => op.op)).toEqual(["add_text"]);
  });
});

describe("the idea cards", () => {
  const piece = shelves([], 2)[0]!.pieces[0]!;
  const ideaRaw = JSON.stringify({
    cards: [
      {
        title: "Crest",
        pitch: "Words over a star.",
        piece: piece.id,
        color: piece.colors[0]!.name,
        ops: [
          { op: "add_text", text: "NO DAYS OFF" },
          { op: "add_stamp", stamp: "chicago-star", color: "#e0182d" },
        ],
        art: null,
      },
    ],
  });

  it("offers and keeps Chey Society's stamps for her designer", async () => {
    spy.studioKitFor.mockResolvedValue(CHEY);
    spy.thinkChat.mockResolvedValue({ thought: { raw: ideaRaw, by: "claude" }, billed: true });
    const result = (await (ideaCards as unknown as Fake)({ data: { ...forged, idea: "" }, userId: "cheyenne" })) as {
      cards: { ops: { op: string }[] }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("cheyenne", { name: false });
    expect(systemSent()).toContain("chicago-skyline");
    expect(result.cards[0]!.ops.map((op) => op.op)).toEqual(["add_text", "add_stamp"]);
  });

  it("offers no stamp to anyone else and drops one the model names anyway", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ thought: { raw: ideaRaw, by: "claude" }, billed: true });
    const result = (await (ideaCards as unknown as Fake)({ data: { ...forged, idea: "" }, userId: "ada" })) as {
      cards: { ops: { op: string }[] }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("ada", { name: false });
    expect(systemSent()).not.toContain("add_stamp");
    expect(result.cards[0]!.ops.map((op) => op.op)).toEqual(["add_text"]);
  });
});

describe("an answer that never came", () => {
  const piece = shelves([], 2)[0]!.pieces[0]!;
  const ideaRaw = JSON.stringify({
    cards: [{ title: "Crest", pitch: "Words.", piece: piece.id, color: piece.colors[0]!.name, ops: [{ op: "add_text", text: "HI" }], art: null }],
  });
  const accept = () => spy.thinkChat.mock.calls[0]?.[3] as (raw: string) => boolean;

  it("lets the chat and the ideas say which text will do, before Grok is asked", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ thought: { raw: chatRaw, by: "claude" }, billed: true });
    await (designChat as unknown as Fake)({ data: chatData, userId: "ada" });
    expect(accept()(chatRaw)).toBe(true);
    expect(accept()("Sure! Here you go.")).toBe(false);
    spy.thinkChat.mockClear();
    spy.thinkChat.mockResolvedValue({ thought: { raw: ideaRaw, by: "claude" }, billed: true });
    await (ideaCards as unknown as Fake)({ data: { idea: "" }, userId: "ada" });
    expect(accept()(ideaRaw)).toBe(true);
    expect(accept()('{"cards":[]}')).toBe(false);
  });

  it("gives the use back when nothing was billed", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ thought: null, billed: false });
    expect(await (designChat as unknown as Fake)({ data: chatData, userId: "ada" })).toEqual({ ok: false, kind: "missed" });
    expect(await (ideaCards as unknown as Fake)({ data: { idea: "" }, userId: "ada" })).toEqual({ ok: false, kind: "missed" });
    expect(spy.giveBack.mock.calls).toEqual([
      ["text", "ada", expect.any(Date)],
      ["text", "ada", expect.any(Date)],
    ]);
    // Each give-back goes to the moment its own use was counted.
    expect(spy.giveBack.mock.calls[0]?.[2]).toBe(spy.admit.mock.calls[0]?.[2]);
    expect(spy.giveBack.mock.calls[1]?.[2]).toBe(spy.admit.mock.calls[1]?.[2]);
  });

  it("gives the use back when there are no pieces to suggest from", async () => {
    catalog.empty = true;
    expect(await (ideaCards as unknown as Fake)({ data: { idea: "" }, userId: "ada" })).toEqual({ ok: false, kind: "missed" });
    expect(spy.thinkChat).not.toHaveBeenCalled();
    expect(spy.giveBack.mock.calls).toEqual([["text", "ada", expect.any(Date)]]);
    expect(spy.giveBack.mock.calls[0]?.[2]).toBe(spy.admit.mock.calls[0]?.[2]);
  });

  it("keeps the use when an answer was billed but would not parse", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ thought: null, billed: true });
    expect(await (designChat as unknown as Fake)({ data: chatData, userId: "ada" })).toEqual({ ok: false, kind: "missed" });
    spy.thinkChat.mockResolvedValue({ thought: { raw: "not json", by: "grok" }, billed: true });
    expect(await (ideaCards as unknown as Fake)({ data: { idea: "" }, userId: "ada" })).toEqual({ ok: false, kind: "missed" });
    expect(spy.giveBack).not.toHaveBeenCalled();
  });
});

describe("myStudioKit", () => {
  it("answers the signed-in user's own kit and reads nothing the browser sent", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    expect(await (myStudioKit as unknown as Fake)({ data: forged, userId: "ada" })).toEqual(OTHER);
    expect(spy.studioKitFor).toHaveBeenCalledWith("ada");
  });
});
