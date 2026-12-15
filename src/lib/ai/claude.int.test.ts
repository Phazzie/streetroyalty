import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { guardedText, textReady, thinkChat, turnTaking } from "./brain.server.ts";
import { reserveSpend, settleSpend, spentToday } from "./budget.server.ts";
import { askClaude, askClaudeTry, CLAUDE_PROVIDER, checkClaudeKey } from "./claude.server.ts";
import { CLAUDE_MODEL, dailyCapMicroUsd } from "./claude-cost.ts";
import { keptClaudeKeyCheck } from "./claude-key-health.server.ts";
import { GROK_PROVIDER, grokCostMicroUsd } from "./grok-cost.ts";
import { completeText } from "./grok.server.ts";
import { admit, providerReady, spend } from "./guard.server.ts";
import { truncateAll } from "../../test/db.ts";
import { claudeMessage } from "../../test/fixtures/anthropic.ts";
import { xaiChat } from "../../test/fixtures/xai.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { asVisitor } from "../../test/request.ts";

/**
 * Claude is paid from the owner's monthly credits, so the cap, the meter and the
 * hand-off to Grok are what keep a busy day from running the bill past them.
 */

const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
const XAI_URL = "https://api.x.ai/v1/chat/completions";

function claudeSays(text: string, usage?: Parameters<typeof claudeMessage>[1], stop?: string) {
  server.use(http.post(CLAUDE_URL, () => HttpResponse.json(claudeMessage(text, usage, stop))));
}

async function lastClaudeBody() {
  const calls = seenTo("api.anthropic.com");
  const call = calls.at(-1);
  await vi.waitFor(() => expect(call?.body).not.toBe(""));
  return { call, body: JSON.parse(call?.body ?? "{}") };
}

/** What Grok answers when it ran out of room: billed, but cut off. */
function grokCutOff(text: string) {
  const reply = xaiChat(text);
  return { ...reply, choices: reply.choices.map((choice) => ({ ...choice, finish_reason: "length" })) };
}

async function textCounts() {
  const sql = await getSql();
  const rows = await sql<{ bucket: string; count: number }>`
    select bucket, count from ai_usage where kind = 'text' order by bucket
  `;
  return rows.map((row) => ({ global: row.bucket === "global", count: Number(row.count) }));
}

async function meterRows() {
  const sql = await getSql();
  return sql<{ provider: string; micro_usd: string | number; calls: number }>`
    select provider, micro_usd, calls from ai_spend order by provider
  `;
}

beforeEach(async () => {
  await truncateAll();
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
  asVisitor("203.0.113.7");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("one call to Claude", () => {
  it("sends the model, a cached system prompt and low effort, with the shop's own key", async () => {
    claudeSays("Here you go.");
    const answer = await askClaude({ system: "Be brief.", messages: [{ role: "user", content: "hi" }] });
    expect(answer).toEqual({ text: "Here you go.", microUsd: 8000 });
    const { call, body } = await lastClaudeBody();
    // This SDK version sends the key as a bearer token.
    expect(call?.headers.get("authorization")).toBe("Bearer sk-ant-test-key");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.system).toEqual([{ type: "text", text: "Be brief.", cache_control: { type: "ephemeral" } }]);
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.max_tokens).toBe(4000);
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("adds what each call cost to today's meter", async () => {
    claudeSays("one", { input_tokens: 1000, output_tokens: 200 });
    await askClaude({ system: "s", messages: [{ role: "user", content: "a" }] });
    claudeSays("two", { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 1000 });
    await askClaude({ system: "s", messages: [{ role: "user", content: "b" }] });
    // 8,000 for the first; 40 + 200 + 200 for the second.
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(8440);
    expect((await meterRows()).filter((row) => row.provider === "claude")).toEqual([
      { provider: "claude", micro_usd: expect.anything(), calls: 2 },
    ]);
  });

  it("makes no call once today's share of the budget is spent", async () => {
    process.env.AI_CLAUDE_MONTHLY_USD = "30"; // $1 a day
    const cap = dailyCapMicroUsd(process.env);
    expect(await reserveSpend(CLAUDE_PROVIDER, cap, cap)).toBe(true);
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("lets only as many calls start at once as today's budget can cover", async () => {
    // $0.30 a day is a cent a day; each call below holds about 8 cents, so only the first may start.
    process.env.AI_CLAUDE_MONTHLY_USD = "0.3";
    // Claude is slow to answer, so every other ask checks the meter while the first is still running.
    server.use(
      http.post(CLAUDE_URL, async () => {
        await delay(300);
        return HttpResponse.json(claudeMessage("ok", { input_tokens: 10, output_tokens: 10 }));
      }),
    );
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })),
    );
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
    // The hold was swapped for the real cost: 10 in at $4/M plus 10 out at $20/M.
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(240);
  });

  it("makes no call when today's own pots can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    claudeSays("never");
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15";
    const sql = await getSql();
    // A signed-out visitor needs no account or saved budget, so only the own pots' read fails.
    await sql`alter table "user" rename to user_away`;
    try {
      expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    } finally {
      await sql`alter table user_away rename to "user"`;
    }
    expect(seenTo("api.anthropic.com")).toEqual([]);
    expect(await meterRows()).toEqual([]);
  });

  it("hands a hold back when the call never ran", async () => {
    expect(await reserveSpend(CLAUDE_PROVIDER, 5000, 1_000_000)).toBe(true);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(5000);
    await settleSpend(CLAUDE_PROVIDER, 5000, 0);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(0);
    expect(await meterRows()).toEqual([{ provider: "claude", micro_usd: expect.anything(), calls: 0 }]);
  });

  it("makes no call with no key, a zero budget, or nothing for Claude to answer", async () => {
    expect(await askClaude({ system: "s", messages: [] })).toBeNull();
    expect(await askClaude({ system: "s", messages: [{ role: "assistant", content: "hello" }] })).toBeNull();
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "   " }] })).toBeNull();
    process.env.AI_CLAUDE_MONTHLY_USD = "0";
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    delete process.env.AI_CLAUDE_MONTHLY_USD;
    process.env.ANTHROPIC_API_KEY = "  ";
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("answers nothing on a refusal or an empty answer, but still counts what they cost", async () => {
    claudeSays("", { input_tokens: 100, output_tokens: 5 }, "refusal");
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "x" }] })).toBeNull();
    claudeSays("", { input_tokens: 100, output_tokens: 5 });
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "y" }] })).toBeNull();
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(1000);
  });

  it("answers nothing, without throwing, when Claude errors", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(
      http.post(CLAUDE_URL, () =>
        HttpResponse.json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, { status: 400 }),
      ),
    );
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    expect(errors).toHaveBeenCalledWith("claude", 400, expect.any(String));
    // Claude refused the request outright, so nothing was billed and the hold goes back.
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(0);
  });

  it("keeps the whole hold when the connection drops, since Claude may still have billed it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.post(CLAUDE_URL, () => HttpResponse.error()));
    expect(await askClaude({ system: "abc", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    // 5 characters is 2 tokens at the cache-write rate, plus 4,000 output tokens: never retried.
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(2 * 5 + 4000 * 20);
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
  });
});

describe("who answers the studio's text jobs", () => {
  it("is Claude when it can", async () => {
    claudeSays('{"reply":"ok","ops":[]}');
    expect(await thinkChat("sys", [{ role: "user", content: "make it red" }])).toEqual({
      thought: { raw: '{"reply":"ok","ops":[]}', by: "claude" },
      billed: true,
    });
    expect(seenTo("api.x.ai")).toEqual([]);
  });

  it("is Grok, with the same instructions, when Claude can't", async () => {
    process.env.XAI_API_KEY = "xai-test-key";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.post(CLAUDE_URL, () => HttpResponse.json({}, { status: 400 })));
    server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat('{"reply":"grok","ops":[]}'))));
    const thought = await thinkChat("sys", [
      { role: "user", content: "make it red" },
      { role: "assistant", content: "done" },
      { role: "user", content: "now blue" },
    ]);
    expect(thought).toEqual({ thought: { raw: '{"reply":"grok","ops":[]}', by: "grok" }, billed: true });
    const [call] = seenTo("api.x.ai");
    await vi.waitFor(() => expect(call?.body).not.toBe(""));
    const body = JSON.parse(call?.body ?? "{}");
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(body.messages[0].content).toBe("sys");
  });

  it("is nobody, so the free reader answers, when neither has a key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(textReady()).toBe(false);
    expect(await thinkChat("sys", [{ role: "user", content: "hi" }])).toEqual({ thought: null, billed: false });
    expect(await guardedText("write a name")).toBeNull();
  });

  it("writes short copy with Claude, counting it against the visitor's allowance", async () => {
    claudeSays("Night Shift Tee");
    process.env.AI_VISITOR_TEXT = "1";
    expect(await guardedText("name this shirt", 40)).toBe("Night Shift Tee");
    const { body } = await lastClaudeBody();
    // Claude thinks first, so a tiny answer still gets room to think.
    expect(body.max_tokens).toBe(1500);
    expect(body.messages[0].content).toBe("name this shirt");
    // The allowance is spent, so the next ask makes no call at all.
    expect(await guardedText("again")).toBeNull();
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
  });

  it("falls back to Grok for copy when Claude has no budget left", async () => {
    process.env.XAI_API_KEY = "xai-test-key";
    process.env.AI_CLAUDE_MONTHLY_USD = "0";
    server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat("Grok Tee"))));
    expect(await guardedText("name this shirt")).toBe("Grok Tee");
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });
});

describe("an answer that was cut off", () => {
  it("is no answer from Claude, but the meter keeps what it really cost", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const stop of ["max_tokens", "model_context_window_exceeded"]) {
      claudeSays("half an ans", { input_tokens: 1000, output_tokens: 200 }, stop);
      expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    }
    // 8,000 each: the real cost from usage, not 0 and not the 80,000-odd hold.
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(16_000);
    expect(console.warn).toHaveBeenCalledWith("claude cut off", { stop: "max_tokens", output: 200 });
  });

  it("says a cut-off Claude reply was billed, and a refused request was not", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    claudeSays("half", { input_tokens: 10, output_tokens: 10 }, "max_tokens");
    expect(await askClaudeTry({ system: "s", messages: [{ role: "user", content: "a" }] })).toEqual({
      answer: null,
      billed: true,
      stop: "max_tokens",
    });
    server.use(http.post(CLAUDE_URL, () => HttpResponse.json({}, { status: 529 })));
    expect(await askClaudeTry({ system: "s", messages: [{ role: "user", content: "b" }] })).toEqual({
      answer: null,
      billed: false,
      stop: null,
    });
    // Nothing was held, so nothing can have been billed.
    delete process.env.ANTHROPIC_API_KEY;
    expect(await askClaudeTry({ system: "s", messages: [{ role: "user", content: "c" }] })).toEqual({
      answer: null,
      billed: false,
      stop: null,
    });
  });

  it("logs a refusal as a refusal, not a cut-off", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    claudeSays("", { input_tokens: 100, output_tokens: 5 }, "refusal");
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "x" }] })).toBeNull();
    expect(console.warn).toHaveBeenCalledWith("claude refused", { stop: "refusal", output: 5 });
    expect(console.warn).not.toHaveBeenCalledWith("claude cut off", expect.anything());
  });

  it("still answers when Claude stopped at a stop sequence", async () => {
    claudeSays("Done.", { input_tokens: 1000, output_tokens: 200 }, "stop_sequence");
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toEqual({
      text: "Done.",
      microUsd: 8000,
    });
  });

  it("is no answer from Grok, but the Grok meter keeps what it cost", async () => {
    process.env.XAI_API_KEY = "xai-test-key";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    server.use(http.post(XAI_URL, () => HttpResponse.json(grokCutOff("Night Sh"))));
    expect(await completeText("name this shirt")).toBeNull();
    expect(await spentToday(GROK_PROVIDER)).toBe(grokCostMicroUsd(xaiChat("").usage));
    expect(console.warn).toHaveBeenCalledWith("xai chat", "cut off", { finish: "length" });
  });

  it("calls an empty Grok reply that finished empty, not cut off", async () => {
    process.env.XAI_API_KEY = "xai-test-key";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat("  "))));
    expect(await completeText("name this shirt")).toBeNull();
    expect(console.warn).toHaveBeenCalledWith("xai chat", "grok empty", { finish: "stop" });
    expect(console.warn).not.toHaveBeenCalledWith("xai chat", "cut off", expect.anything());
  });
});

describe("one fallback, never a loop", () => {
  const ok = (raw: string) => raw.startsWith("{");

  beforeEach(() => {
    process.env.XAI_API_KEY = "xai-test-key";
  });

  it("asks Grok once when Claude's text won't do, and keeps Grok's", async () => {
    claudeSays("Sure! Here is a design idea.");
    server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat('{"reply":"grok","ops":[]}'))));
    expect(await thinkChat("sys", [{ role: "user", content: "hi" }], undefined, ok)).toEqual({
      thought: { raw: '{"reply":"grok","ops":[]}', by: "grok" },
      billed: true,
    });
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
    expect(seenTo("api.x.ai")).toHaveLength(1);
  });

  it("gives up after one Claude call and one Grok call when neither will do", async () => {
    claudeSays("not json");
    server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat("also not json"))));
    expect(await thinkChat("sys", [{ role: "user", content: "hi" }], undefined, ok)).toEqual({
      thought: null,
      billed: true,
    });
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
    expect(seenTo("api.x.ai")).toHaveLength(1);
  });

  it("asks Grok once after a cut-off Claude reply", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    claudeSays('{"reply":"cut', undefined, "max_tokens");
    server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat('{"reply":"grok","ops":[]}'))));
    const result = await thinkChat("sys", [{ role: "user", content: "hi" }], undefined, ok);
    expect(result.thought?.by).toBe("grok");
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
    expect(seenTo("api.x.ai")).toHaveLength(1);
  });

  it("says it was billed when Claude billed a cut-off reply, even though Grok refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    claudeSays('{"reply":"cut', undefined, "max_tokens");
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 503 })));
    expect(await thinkChat("sys", [{ role: "user", content: "hi" }], undefined, ok)).toEqual({
      thought: null,
      billed: true,
    });
  });

  it("says nothing was billed when both refused the request", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.post(CLAUDE_URL, () => HttpResponse.json({}, { status: 529 })));
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 503 })));
    expect(await thinkChat("sys", [{ role: "user", content: "hi" }], undefined, ok)).toEqual({
      thought: null,
      billed: false,
    });
  });
});

describe("a daily text use with no answer", () => {
  beforeEach(() => {
    process.env.XAI_API_KEY = "xai-test-key";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("is given back when Claude and Grok both refused the request", async () => {
    await spend("text");
    const before = await textCounts();
    expect(before).toEqual([
      { global: true, count: 1 },
      { global: false, count: 1 },
    ]);
    server.use(http.post(CLAUDE_URL, () => HttpResponse.json({}, { status: 529 })));
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 429 })));
    expect(await guardedText("name this shirt")).toBeNull();
    expect(await textCounts()).toEqual(before);
  });

  it("is given back to the day it was counted on when the call runs past midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-02T00:00:05Z") });
    await spend("text"); // a use that belongs to the new day
    vi.setSystemTime(new Date("2026-03-01T23:59:59Z"));
    server.use(
      http.post(CLAUDE_URL, () => {
        vi.setSystemTime(new Date("2026-03-02T00:00:10Z"));
        return HttpResponse.json({}, { status: 529 });
      }),
    );
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 503 })));
    expect(await guardedText("name this shirt")).toBeNull();
    const sql = await getSql();
    const rows = await sql<{ day: string; bucket: string; count: number }>`
      select day, bucket, count from ai_usage where kind = 'text' order by day, bucket
    `;
    expect(rows.map((row) => `${row.day} ${row.bucket === "global" ? "site" : "visitor"} ${Number(row.count)}`)).toEqual([
      "2026-03-01 site 0",
      "2026-03-01 visitor 0",
      "2026-03-02 site 1",
      "2026-03-02 visitor 1",
    ]);
  });

  it("is kept when Claude billed a cut-off reply, even though Grok failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    claudeSays("Night Sh", { input_tokens: 100, output_tokens: 1500 }, "max_tokens");
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 503 })));
    expect(await guardedText("name this shirt")).toBeNull();
    expect(await textCounts()).toEqual([
      { global: true, count: 1 },
      { global: false, count: 1 },
    ]);
  });
});

describe("turn order for Claude", () => {
  it("starts with the designer, joins back-to-back lines and drops empty ones", () => {
    expect(
      turnTaking([
        { role: "assistant", content: "Welcome!" },
        { role: "user", content: "make it red" },
        { role: "user", content: "  " },
        { role: "user", content: "and bigger" },
        { role: "assistant", content: "done" },
        { role: "user", content: "thanks" },
      ]),
    ).toEqual([
      { role: "user", content: "make it red\n\nand bigger" },
      { role: "assistant", content: "done" },
      { role: "user", content: "thanks" },
    ]);
  });
});

describe("the gate with only a Claude key", () => {
  it("lets text through but keeps pictures and video closed", async () => {
    expect(providerReady("text")).toBe(true);
    expect(providerReady("image")).toBe(false);
    expect(await admit("text")).toBe("ok");
    expect(await admit("image")).toBe("unavailable");
    expect(await admit("video")).toBe("unavailable");
  });
});

describe("checking the key", () => {
  const COUNT_URL = "https://api.anthropic.com/v1/messages/count_tokens";
  const refusal = (status: number, message: string) =>
    http.post(COUNT_URL, () =>
      HttpResponse.json({ type: "error", error: { type: "invalid_request_error", message } }, { status }),
    );

  it("says the key works when Anthropic counts tokens on the shop's model, and spends nothing", async () => {
    let model: unknown;
    server.use(
      http.post(COUNT_URL, async ({ request }) => {
        model = ((await request.json()) as { model?: unknown }).model;
        return HttpResponse.json({ input_tokens: 8 });
      }),
    );
    expect(await checkClaudeKey()).toEqual({ claude: "ok", model: CLAUDE_MODEL });
    expect(model).toBe(CLAUDE_MODEL);
    expect(seenTo("api.anthropic.com").map((call) => call.method)).toEqual(["POST"]);
    expect(await meterRows()).toEqual([]);
  });

  it("passes on Anthropic's reason when the key is refused", async () => {
    const message = "This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header.";
    server.use(refusal(400, message));
    expect(await checkClaudeKey()).toEqual({ claude: "rejected", status: 400, reason: message });
  });

  it("calls a busy or broken Anthropic unreachable, not a bad key", async () => {
    server.use(refusal(429, "Number of requests has exceeded your rate limit."));
    expect(await checkClaudeKey()).toEqual({ claude: "unreachable", status: 429 });
    server.use(refusal(529, "Overloaded"));
    expect(await checkClaudeKey()).toEqual({ claude: "unreachable", status: 529 });
  });

  it("says the key is missing without calling anyone", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(await checkClaudeKey()).toEqual({ claude: "missing" });
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("tells a network failure apart from a refusal", async () => {
    server.use(http.post(COUNT_URL, () => HttpResponse.error()));
    expect(await checkClaudeKey()).toEqual({ claude: "unreachable" });
  });

  it("names the workspace when the key needs one", async () => {
    process.env.ANTHROPIC_WORKSPACE_ID = "wrkspc_test";
    server.use(http.post(COUNT_URL, () => HttpResponse.json({ input_tokens: 8 })));
    expect(await checkClaudeKey()).toMatchObject({ claude: "ok" });
    expect(seenTo("api.anthropic.com").at(-1)?.headers.get("anthropic-workspace-id")).toBe("wrkspc_test");
  });

  it("asks Anthropic once for a burst of visitors, and keeps the answer", async () => {
    let calls = 0;
    server.use(
      http.post(COUNT_URL, async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return HttpResponse.json({ input_tokens: 8 });
      }),
    );
    const answers = await Promise.all(Array.from({ length: 25 }, () => keptClaudeKeyCheck()));
    expect(answers.every((answer) => answer.claude === "ok")).toBe(true);
    expect(await keptClaudeKeyCheck()).toMatchObject({ claude: "ok" });
    expect(calls).toBe(1);
  });
});
