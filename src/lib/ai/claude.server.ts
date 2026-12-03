import Anthropic from "@anthropic-ai/sdk";
import { reserveSpend, settleSpend } from "./budget.server.ts";
import { CLAUDE_MODEL, costMicroUsd, dailyCapMicroUsd, maxCostMicroUsd, microToCents } from "./claude-cost.ts";

/**
 * The studio's one door to Claude. Every text and thinking job goes through `askClaude`,
 * which holds the most the call could cost against the day's dollar cap before it
 * starts, settles the hold against the real cost afterwards, and answers null instead
 * of throwing whenever Claude can't help (no key, cap reached, meter unreadable,
 * declined, timed out), so the caller can fall back to Grok or the free reader.
 */

export const CLAUDE_PROVIDER = "claude";

function key(): string | undefined {
  const value = process.env.ANTHROPIC_API_KEY?.trim();
  return value ? value : undefined;
}

/** Whether a key is set. Says nothing about today's budget. */
export function claudeReady(): boolean {
  return Boolean(key());
}

let cached: { key: string; client: Anthropic } | null = null;

function client(apiKey: string): Anthropic {
  if (cached?.key === apiKey) return cached.client;
  // The address and key are set here on purpose, so a stray ANTHROPIC_BASE_URL or
  // auth token in the environment can never redirect the shop's calls or its bill.
  const made = new Anthropic({
    apiKey,
    authToken: null,
    baseURL: "https://api.anthropic.com",
    // No automatic retries: a retried timeout could be billed twice under one hold. Grok is the retry.
    maxRetries: 0,
    timeout: 45_000,
  });
  cached = { key: apiKey, client: made };
  return made;
}

export type ClaudeMessage = { role: "user" | "assistant"; content: string };

export type ClaudeAsk = {
  /** The standing instructions. Kept identical between calls so they are cached. */
  system: string;
  messages: ClaudeMessage[];
  /** Room for thinking and the answer together. */
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
};

export type ClaudeAnswer = { text: string; microUsd: number };

/** One call to Claude. Null when there is no key, the day's budget is spent, or the call fails. */
export async function askClaude(ask: ClaudeAsk): Promise<ClaudeAnswer | null> {
  const apiKey = key();
  if (!apiKey) return null;
  const messages = ask.messages.filter((message) => message.content.trim());
  if (messages.length === 0 || messages.at(-1)?.role !== "user") return null;
  const maxTokens = ask.maxTokens ?? 4000;
  const inputChars = ask.system.length + messages.reduce((sum, message) => sum + message.content.length, 0);
  const hold = maxCostMicroUsd(inputChars, maxTokens);
  // One clock for the hold and its settlement, so a call that spans midnight settles the day it was held on.
  const now = new Date();
  if (!(await reserveSpend(CLAUDE_PROVIDER, hold, dailyCapMicroUsd(process.env), now))) return null;
  // What to settle the hold at. It stays at the full hold unless the call is known to
  // have cost less: a timeout or dropped connection may still have been billed.
  let charge = hold;
  try {
    const response = await client(apiKey).messages.create({
      model: CLAUDE_MODEL,
      max_tokens: maxTokens,
      system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }],
      messages,
      output_config: { effort: ask.effort ?? "low" },
    });
    const microUsd = costMicroUsd(response.usage);
    charge = microUsd;
    console.info("claude", {
      cents: microToCents(microUsd),
      input: response.usage.input_tokens,
      cached: response.usage.cache_read_input_tokens ?? 0,
      output: response.usage.output_tokens,
      stop: response.stop_reason,
    });
    if (response.stop_reason === "refusal") return null;
    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    return text ? { text, microUsd } : null;
  } catch (error) {
    if (error instanceof Anthropic.APIError && typeof error.status === "number") {
      // Claude answered with an error status, so the request was refused and not billed.
      charge = 0;
      console.error("claude", error.status, error.message.slice(0, 300));
    } else {
      console.error("claude", error);
    }
    return null;
  } finally {
    await settleSpend(CLAUDE_PROVIDER, hold, charge, now);
  }
}
