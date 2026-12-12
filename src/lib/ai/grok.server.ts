import { reserveSpend, settleSpend } from "./budget.server.ts";
import {
  GROK_MODEL,
  GROK_PROVIDER,
  grokCostMicroUsd,
  grokDailyCapMicroUsd,
  grokMaxCostMicroUsd,
  grokPersonDailyCapMicroUsd,
  type GrokUsage,
} from "./grok-cost.ts";
import { usageDay } from "./limits.ts";
import { meterPerson } from "./person.server.ts";

/**
 * Grok, the backup for the studio's text jobs. Like Claude, every call holds the most it
 * could cost against the day's Grok budget and the person's own share of it before it
 * starts, and settles the hold against the real cost afterwards. Null instead of
 * throwing whenever Grok can't help (no key, budget spent, meter unreadable, failed).
 */

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

type GrokBody = {
  max_tokens: number;
  temperature: number;
  response_format?: { type: "json_object" };
  messages: ChatMessage[];
};

type GrokReply = {
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  usage?: GrokUsage | null;
};

/** What one Grok call came to: the text if it finished, and whether it may have been billed. */
export type GrokTry = { text: string | null; billed: boolean };

const UNSENT: GrokTry = { text: null, billed: false };

function key(): string | undefined {
  const value = process.env.XAI_API_KEY?.trim();
  return value ? value : undefined;
}

/** One metered call. `label` names it in the logs. */
async function callGrok(body: GrokBody, timeoutMs: number, label: string, userId?: string): Promise<GrokTry> {
  const apiKey = key();
  if (!apiKey) return UNSENT;
  const now = new Date();
  const who = meterPerson(usageDay(now), userId);
  if (!who) return UNSENT;
  const inputChars = body.messages.reduce((sum, message) => sum + message.content.length, 0);
  const hold = grokMaxCostMicroUsd(inputChars, body.max_tokens);
  const share = { who, capMicro: grokPersonDailyCapMicroUsd(process.env) };
  if (!(await reserveSpend(GROK_PROVIDER, hold, grokDailyCapMicroUsd(process.env), now, share))) return UNSENT;
  // Stays at the full hold unless the call is known to have cost less.
  let charge = hold;
  let text: string | null = null;
  try {
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: GROK_MODEL, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      // An error status means the request was refused and not billed.
      charge = 0;
      console.error(label, res.status);
    } else {
      const reply = (await res.json()) as GrokReply;
      if (reply.usage) charge = grokCostMicroUsd(reply.usage);
      const choice = reply.choices?.[0];
      const content = choice?.message?.content?.trim() || null;
      // A reply that ran out of room is half an answer: billed, but not shown.
      if (choice?.finish_reason === "length") console.warn(label, "cut off", { finish: choice.finish_reason });
      else if (!content) console.warn(label, "grok empty", { finish: choice?.finish_reason });
      else text = content;
    }
  } catch (error) {
    console.error(label, error);
  } finally {
    await settleSpend(GROK_PROVIDER, hold, charge, now, who);
  }
  return { text, billed: charge > 0 };
}

/** One short user-initiated completion. Null when the key is missing, the budget is spent, the call fails or it was cut off. */
export async function completeText(prompt: string, maxTokens = 180, userId?: string): Promise<string | null> {
  return (await completeTextTry(prompt, maxTokens, userId)).text;
}

/** The same completion, saying whether it may have been billed. */
export async function completeTextTry(prompt: string, maxTokens = 180, userId?: string): Promise<GrokTry> {
  return callGrok(
    { max_tokens: maxTokens, temperature: 0.4, messages: [{ role: "user", content: prompt.slice(0, 1200) }] },
    25_000,
    "xai chat",
    userId,
  );
}

/** A short conversation for the design chat. Asks for JSON back. Null when Grok can't answer. */
export async function completeChat(messages: ChatMessage[], maxTokens = 700, userId?: string): Promise<string | null> {
  return (await completeChatTry(messages, maxTokens, userId)).text;
}

/** The same conversation turn, saying whether it may have been billed. */
export async function completeChatTry(messages: ChatMessage[], maxTokens = 700, userId?: string): Promise<GrokTry> {
  return callGrok(
    {
      max_tokens: maxTokens,
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: messages.map((message) => ({ ...message, content: message.content.slice(0, 12_000) })),
    },
    30_000,
    "xai design chat",
    userId,
  );
}
