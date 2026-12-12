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
}));
vi.mock("./studio-kit.server.ts", () => ({ studioKitFor: spy.studioKitFor }));
vi.mock("../ai/brain.server.ts", () => ({ thinkChat: spy.thinkChat }));
vi.mock("../ai/guard.server.ts", () => ({
  admit: async () => "ok",
  remaining: async () => 5,
  providerReady: () => true,
}));
vi.mock("../pod/catalog.server.ts", () => ({ listPieces: async () => [] }));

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
  spy.studioKitFor.mockReset();
  spy.thinkChat.mockReset();
});

const systemSent = () => String(spy.thinkChat.mock.calls[0]?.[0] ?? "");

describe("the design chat", () => {
  it("offers and keeps Chey Society's stamps for her designer", async () => {
    spy.studioKitFor.mockResolvedValue(CHEY);
    spy.thinkChat.mockResolvedValue({ raw: chatRaw });
    const result = (await (designChat as unknown as Fake)({ data: chatData, userId: "cheyenne" })) as {
      ops: { op: string }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("cheyenne", { name: false });
    expect(systemSent()).toContain("chicago-skyline");
    expect(result.ops.map((op) => op.op)).toEqual(["add_stamp", "add_text"]);
  });

  it("offers no stamp to anyone else and drops one the model names anyway", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ raw: chatRaw });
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
    spy.thinkChat.mockResolvedValue({ raw: ideaRaw });
    const result = (await (ideaCards as unknown as Fake)({ data: { ...forged, idea: "" }, userId: "cheyenne" })) as {
      cards: { ops: { op: string }[] }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("cheyenne", { name: false });
    expect(systemSent()).toContain("chicago-skyline");
    expect(result.cards[0]!.ops.map((op) => op.op)).toEqual(["add_text", "add_stamp"]);
  });

  it("offers no stamp to anyone else and drops one the model names anyway", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    spy.thinkChat.mockResolvedValue({ raw: ideaRaw });
    const result = (await (ideaCards as unknown as Fake)({ data: { ...forged, idea: "" }, userId: "ada" })) as {
      cards: { ops: { op: string }[] }[];
    };
    expect(spy.studioKitFor).toHaveBeenCalledWith("ada", { name: false });
    expect(systemSent()).not.toContain("add_stamp");
    expect(result.cards[0]!.ops.map((op) => op.op)).toEqual(["add_text"]);
  });
});

describe("myStudioKit", () => {
  it("answers the signed-in user's own kit and reads nothing the browser sent", async () => {
    spy.studioKitFor.mockResolvedValue(OTHER);
    expect(await (myStudioKit as unknown as Fake)({ data: forged, userId: "ada" })).toEqual(OTHER);
    expect(spy.studioKitFor).toHaveBeenCalledWith("ada");
  });
});
