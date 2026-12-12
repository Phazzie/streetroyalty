import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { completeChat } from "./grok.server.ts";
import { remaining, spend } from "./guard.server.ts";
import { parseAnswer, systemPrompt } from "../studio/chat.ts";
import { truncateAll } from "../../test/db.ts";
import { xaiChat } from "../../test/fixtures/xai.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { asVisitor } from "../../test/request.ts";
import { claudeMessage } from "../../test/fixtures/anthropic.ts";

// The design chat's server function, run with a stand-in for TanStack's builder: the
// signed-in user arrives in `context` the way authMiddleware puts it there.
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
        (call: { data?: unknown; userId: string }) =>
          fn({ data: check(call.data), context: { userId: call.userId } }),
    };
    return builder;
  },
}));
vi.mock("../auth/middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../studio/studio-kit.server.ts", () => ({
  studioKitFor: async () => ({ id: "", name: "Moth & Rust" }),
}));

const { designChat } = await import("./design-chat.ts");

beforeEach(async () => {
  await truncateAll();
  process.env.XAI_API_KEY = "xai-test-key";
  asVisitor("203.0.113.7");
});

describe("the design chat's call to xAI", () => {
  it("sends the instructions and the turn, asks for JSON, and the answer parses into edits", async () => {
    const answer = JSON.stringify({ reply: "Red now.", ops: [{ op: "edit", layer: "t1", color: "#e0182d" }] });
    server.use(http.post("https://api.x.ai/v1/chat/completions", () => HttpResponse.json(xaiChat(answer))));
    const raw = await completeChat([
      { role: "system", content: systemPrompt() },
      { role: "user", content: "make it red" },
    ]);
    expect(parseAnswer(raw ?? "")).toEqual({ reply: "Red now.", ops: [{ op: "edit", layer: "t1", color: "#e0182d" }] });
    const [call] = seenTo("api.x.ai");
    await vi.waitFor(() => expect(call?.body).not.toBe(""));
    const body = JSON.parse(call?.body ?? "{}");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual(["system", "user"]);
  });

  it("answers nothing, without throwing, when xAI fails or there is no key", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.post("https://api.x.ai/v1/chat/completions", () => HttpResponse.json({}, { status: 503 })));
    expect(await completeChat([{ role: "user", content: "hi" }])).toBeNull();
    delete process.env.XAI_API_KEY;
    expect(await completeChat([{ role: "user", content: "hi" }])).toBeNull();
  });
});

describe("what a visitor has left", () => {
  it("counts down as they spend, and reading it spends nothing", async () => {
    process.env.AI_VISITOR_IMAGE = "3";
    expect(await remaining("image")).toBe(3);
    expect(await remaining("image")).toBe(3);
    await spend("image");
    expect(await remaining("image")).toBe(2);
    await spend("image");
    await spend("image");
    await spend("image");
    expect(await remaining("image")).toBe(0);
  });
});

describe("a design chat turn with no answer", () => {
  const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
  const XAI_URL = "https://api.x.ai/v1/chat/completions";
  const turn = {
    message: "put the star on the back",
    context: {
      blank: { id: "hoodie-pullover", name: "Hoodie", type: "Hoodie" },
      spots: [{ placement: "back", title: "Back" }],
      placement: "back",
    },
  };
  const ask = () => (designChat as unknown as (call: { data: unknown; userId: string }) => Promise<unknown>)({ data: turn, userId: "ada" });

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("keeps the use when Claude billed a cut-off reply and Grok refused", async () => {
    server.use(http.post(CLAUDE_URL, () => HttpResponse.json(claudeMessage('{"reply":"Star on', undefined, "max_tokens"))));
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 503 })));
    expect(await ask()).toEqual({ ok: false, kind: "missed" });
    expect(await remaining("text", "ada")).toBe(39);
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
    expect(seenTo("api.x.ai")).toHaveLength(1);
  });

  it("gives the use back when both refused the request", async () => {
    server.use(http.post(CLAUDE_URL, () => HttpResponse.json({}, { status: 529 })));
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 503 })));
    expect(await ask()).toEqual({ ok: false, kind: "missed" });
    expect(await remaining("text", "ada")).toBe(40);
  });
});
