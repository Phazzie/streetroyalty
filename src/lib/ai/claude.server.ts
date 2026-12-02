import Anthropic from "@anthropic-ai/sdk";
import { recordSpend, spentToday } from "./budget.server.ts";
import { CLAUDE_MODEL, costMicroUsd, dailyCapMicroUsd, microToCents, underCap } from "./claude-cost.ts";

/**
 * The studio's one door to Claude. Every text and thinking job goes through `askClaude`,
 * which checks the day's dollar cap first, records what the call cost afterwards, and
 * answers null instead of throwing whenever Claude can't help (no key, cap reached,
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
    maxRetries: 1,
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
  const cap = dailyCapMicroUsd(process.env);
  if (!underCap(await spentToday(CLAUDE_PROVIDER), cap)) return null;
  const messages = ask.messages.filter((message) => message.content.trim());
  if (messages.length === 0 || messages.at(-1)?.role !== "user") return null;
  try {
    const response = await client(apiKey).messages.create({
      model: CLAUDE_MODEL,
      max_tokens: ask.maxTokens ?? 4000,
      system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }],
      messages,
      output_config: { effort: ask.effort ?? "low" },
    });
    const microUsd = costMicroUsd(response.usage);
    await recordSpend(CLAUDE_PROVIDER, microUsd);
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
    if (error instanceof Anthropic.APIError) {
      console.error("claude", error.status, error.message.slice(0, 300));
    } else {
      console.error("claude", error);
    }
    return null;
  }
}
