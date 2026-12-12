import Anthropic from "@anthropic-ai/sdk";
import { reserveSpend, settleSpend } from "./budget.server.ts";
import {
  CLAUDE_MODEL,
  costMicroUsd,
  dailyCapMicroUsd,
  maxCostMicroUsd,
  microToCents,
  namedBudgetFor,
  OPEN_POT_METER,
  openPotMicroUsd,
  personCapForEmail,
  setAsideFor,
} from "./claude-cost.ts";
import { usageDay } from "./limits.ts";
import { savedBudgetFor, setAsideToday } from "./budgets.server.ts";
import { accountEmail, meterPerson } from "./person.server.ts";

/**
 * The studio's one door to Claude. Every text and thinking job goes through `askClaude`,
 * which holds the most the call could cost against the day's dollar cap, and against the
 * person's own share of it, before it starts, settles the hold against the real cost afterwards, and answers null instead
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

let cached: { key: string; workspace: string | undefined; client: Anthropic } | null = null;

/** Set only for a key that isn't tied to one Anthropic workspace; Anthropic then asks which to bill. */
function workspace(): string | undefined {
  const value = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  return value ? value : undefined;
}

function client(apiKey: string): Anthropic {
  if (cached?.key === apiKey && cached.workspace === workspace()) return cached.client;
  // The address and key are set here on purpose, so a stray ANTHROPIC_BASE_URL or
  // auth token in the environment can never redirect the shop's calls or its bill.
  const made = new Anthropic({
    apiKey,
    authToken: null,
    baseURL: "https://api.anthropic.com",
    // No automatic retries: a retried timeout could be billed twice under one hold. Grok is the retry.
    maxRetries: 0,
    timeout: 45_000,
    defaultHeaders: workspace() ? { "anthropic-workspace-id": workspace() } : undefined,
  });
  cached = { key: apiKey, workspace: workspace(), client: made };
  return made;
}

export type ClaudeMessage = { role: "user" | "assistant"; content: string };

/** A picture Claude looks at, as base64 without the data: prefix. */
export type ClaudeImage = { mediaType: "image/png" | "image/jpeg" | "image/webp"; data: string };

export type ClaudeAsk = {
  /** The standing instructions. Kept identical between calls so they are cached. */
  system: string;
  messages: ClaudeMessage[];
  /** Pictures shown with the last message. Keep them under 1000 pixels a side; each costs about 1,600 tokens. */
  images?: ClaudeImage[];
  /** Room for thinking and the answer together. */
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** The signed-in account the call is for, so it is charged to their share of the day. */
  userId?: string;
};

export type ClaudeAnswer = { text: string; microUsd: number };

/**
 * What a picture is held at, in the characters the hold counts in (three per token).
 * Claude bills a picture by its pixels, at most about 1,600 tokens once it is under
 * 1,568 pixels a side, so 2,000 tokens is a safe ceiling.
 */
const IMAGE_CHARS = 2000 * 3;

function withImages(messages: ClaudeMessage[], images: ClaudeImage[]): Anthropic.MessageParam[] {
  if (images.length === 0) return messages;
  return messages.map((message, index) =>
    index === messages.length - 1
      ? {
          role: message.role,
          content: [
            ...images.map((image) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: image.mediaType, data: image.data },
            })),
            { type: "text" as const, text: message.content },
          ],
        }
      : message,
  );
}

/** One call to Claude. Null when there is no key, the day's budget is spent, the call fails or the reply was cut off. */
export async function askClaude(ask: ClaudeAsk): Promise<ClaudeAnswer | null> {
  return (await askClaudeTry(ask)).answer;
}

/**
 * What one call to Claude came to: the answer if it finished, whether it may have been
 * billed (so a daily use is only given back when it wasn't), and why it stopped.
 */
export type ClaudeTry = { answer: ClaudeAnswer | null; billed: boolean; stop: string | null };

const UNSENT: ClaudeTry = { answer: null, billed: false, stop: null };

/** The same one call, never retried. A reply that stopped for any reason but finishing is no answer. */
export async function askClaudeTry(ask: ClaudeAsk): Promise<ClaudeTry> {
  const apiKey = key();
  if (!apiKey) return UNSENT;
  const messages = ask.messages.filter((message) => message.content.trim());
  if (messages.length === 0 || messages.at(-1)?.role !== "user") return UNSENT;
  const maxTokens = ask.maxTokens ?? 4000;
  const images = (ask.images ?? []).slice(0, 4);
  const inputChars =
    ask.system.length +
    messages.reduce((sum, message) => sum + message.content.length, 0) +
    images.length * IMAGE_CHARS;
  const hold = maxCostMicroUsd(inputChars, maxTokens);
  // One clock for the hold and its settlement, so a call that spans midnight settles the day it was held on.
  const now = new Date();
  const who = meterPerson(usageDay(now), ask.userId);
  if (!who) return UNSENT;
  // An account or budget that can't be read stops the call (Grok answers instead) rather
  // than guessing, because a saved budget can be smaller than the usual share.
  const budget = await accountEmail(ask.userId)
    .then(async (email) => ({ email, saved: await savedBudgetFor(email), setAside: await setAsideToday() }))
    .catch((error: unknown) => {
      console.error("ai budget read", error);
      return null;
    });
  if (!budget) return UNSENT;
  const { email, saved, setAside } = budget;
  // Someone with a set-aside is held on their own row and the site's only; everyone else
  // shares the open pot, so they can't spend the part of the day kept for them. The pot is
  // held even when nothing is set aside (capped at the whole day), so a reserve that appears
  // mid-day already counts what everyone else spent.
  const named = namedBudgetFor(email, process.env, saved);
  const keptForThem = named !== null && setAsideFor(named.micro, process.env) > 0;
  const pool = keptForThem ? undefined : { meter: OPEN_POT_METER, capMicro: openPotMicroUsd(process.env, setAside) };
  const share = { who, capMicro: personCapForEmail(email, process.env, saved), pool };
  if (!(await reserveSpend(CLAUDE_PROVIDER, hold, dailyCapMicroUsd(process.env), now, share))) return UNSENT;
  // What to settle the hold at. It stays at the full hold unless the call is known to
  // have cost less: a timeout or dropped connection may still have been billed.
  let charge = hold;
  let answer: ClaudeAnswer | null = null;
  let stop: string | null = null;
  try {
    const response = await client(apiKey).messages.create({
      model: CLAUDE_MODEL,
      max_tokens: maxTokens,
      system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }],
      messages: withImages(messages, images),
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
    stop = response.stop_reason;
    // Only a reply that finished is an answer. Anything else (out of room, refused, paused)
    // is half an answer or none, still billed at what it really cost.
    if (stop === "end_turn" || stop === "stop_sequence") {
      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
      answer = text ? { text, microUsd } : null;
    } else {
      console.warn(stop === "refusal" ? "claude refused" : "claude cut off", { stop, output: response.usage.output_tokens });
    }
  } catch (error) {
    if (error instanceof Anthropic.APIError && typeof error.status === "number") {
      // Claude answered with an error status, so the request was refused and not billed.
      charge = 0;
      console.error("claude", error.status, error.message.slice(0, 300));
    } else {
      console.error("claude", error);
    }
  } finally {
    await settleSpend(CLAUDE_PROVIDER, hold, charge, now, who, pool?.meter);
  }
  // A timeout keeps the whole hold, so it counts as billed: the safe side.
  return { answer, billed: charge > 0, stop };
}

export type ClaudeKeyCheck =
  | { claude: "missing" }
  | { claude: "ok"; model: string }
  | { claude: "rejected"; status: number; reason: string }
  | { claude: "unreachable"; status?: number };

/**
 * Statuses that say this key (or its workspace, or its access to the model) is wrong, so
 * waiting will not fix it. A 429 or a 5xx says Anthropic is busy or down, not that the key
 * is bad, and is reported as unreachable.
 */
const REFUSED = new Set([400, 401, 403, 404]);

/**
 * Whether Anthropic lets this key use the model the shop asks for, by counting the tokens
 * of a one-word message: a free call that writes nothing and spends nothing. The reason is
 * Anthropic's own error message, which never contains the key.
 */
export async function checkClaudeKey(): Promise<ClaudeKeyCheck> {
  const apiKey = key();
  if (!apiKey) return { claude: "missing" };
  try {
    await client(apiKey).messages.countTokens(
      { model: CLAUDE_MODEL, messages: [{ role: "user", content: "hi" }] },
      { timeout: 10_000, maxRetries: 0 },
    );
    return { claude: "ok", model: CLAUDE_MODEL };
  } catch (error) {
    if (error instanceof Anthropic.APIError && typeof error.status === "number") {
      if (!REFUSED.has(error.status)) return { claude: "unreachable", status: error.status };
      const body = error.error as { error?: { message?: unknown } } | undefined;
      const message = typeof body?.error?.message === "string" ? body.error.message : error.message;
      return { claude: "rejected", status: error.status, reason: message.slice(0, 300) };
    }
    return { claude: "unreachable" };
  }
}
