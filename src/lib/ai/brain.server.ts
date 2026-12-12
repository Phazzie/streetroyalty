import { askClaudeTry, claudeReady, type ClaudeMessage } from "./claude.server.ts";
import { completeChatTry, completeTextTry } from "./grok.server.ts";

/**
 * Who does the studio's text and thinking jobs. Claude goes first; if it has no key,
 * has used up today's budget, declines or fails, Grok takes the same job; if neither
 * answers, the caller falls back to its free, no-AI answer. Only `guardedText` counts the
 * visitor's allowance; other callers do that before they get here.
 */

export type Brain = "claude" | "grok";

export type Thought = { raw: string; by: Brain };

/** The thought, if one came back that will do, and whether either call may have been billed. */
export type Thinking = { thought: Thought | null; billed: boolean };

/** Whether any text service has a key. */
export function textReady(): boolean {
  return claudeReady() || Boolean(process.env.XAI_API_KEY?.trim());
}

/**
 * Claude wants the conversation to start with the designer and take turns. Leading
 * assistant lines are dropped and back-to-back lines from the same side are joined.
 */
export function turnTaking(lines: ClaudeMessage[]): ClaudeMessage[] {
  const out: ClaudeMessage[] = [];
  for (const line of lines) {
    const content = line.content.trim();
    if (!content) continue;
    if (out.length === 0 && line.role !== "user") continue;
    const last = out.at(-1);
    if (last && last.role === line.role) {
      last.content = `${last.content}\n\n${content}`;
    } else {
      out.push({ role: line.role, content });
    }
  }
  return out;
}

/**
 * A conversation turn that should come back as JSON, such as the design chat. `accept`
 * says whether a reply will do; one that won't goes to Grok. At most one Claude call and
 * one Grok call, never a loop.
 */
export async function thinkChat(
  system: string,
  lines: ClaudeMessage[],
  userId?: string,
  accept: (raw: string) => boolean = () => true,
): Promise<Thinking> {
  const messages = turnTaking(lines);
  // 4,000 on purpose: thinking counts inside it, so less would cut off more answers.
  const claude = await askClaudeTry({ system, messages, maxTokens: 4000, effort: "low", userId });
  if (claude.answer && accept(claude.answer.text)) {
    return { thought: { raw: claude.answer.text, by: "claude" }, billed: claude.billed };
  }
  const grok = await completeChatTry([{ role: "system", content: system }, ...messages], 700, userId);
  const billed = claude.billed || grok.billed;
  if (grok.text && accept(grok.text)) return { thought: { raw: grok.text, by: "grok" }, billed };
  return { thought: null, billed };
}

const WRITER =
  "You write short copy for an independent streetwear print shop. Answer with only what is asked for, in the exact format asked for, with no preamble.";

/**
 * A one-shot writing job, counted against the visitor's daily text allowance first. The
 * use is given back when nothing answered and nothing was billed.
 */
export async function guardedText(prompt: string, maxTokens = 180, userId?: string): Promise<string | null> {
  if (!textReady()) return null;
  const { giveBack, spend } = await import("./guard.server.ts");
  // One moment for the count and any give-back, so a call that spans midnight gives back to its own day.
  const counted = new Date();
  if (!(await spend("text", userId, counted)).ok) return null;
  // Claude thinks before it answers, so it gets room for that on top of the short answer.
  const claude = await askClaudeTry({
    system: WRITER,
    messages: [{ role: "user", content: prompt.slice(0, 1200) }],
    maxTokens: Math.max(1500, maxTokens),
    effort: "low",
    userId,
  });
  if (claude.answer) return claude.answer.text;
  const grok = await completeTextTry(prompt, maxTokens, userId);
  if (grok.text) return grok.text;
  if (!claude.billed && !grok.billed) await giveBack("text", userId, counted);
  return null;
}
