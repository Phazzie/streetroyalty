import { askClaude, claudeReady, type ClaudeMessage } from "./claude.server.ts";
import { completeChat, completeText } from "./grok.server.ts";

/**
 * Who does the studio's text and thinking jobs. Claude goes first; if it has no key,
 * has used up today's budget, declines or fails, Grok takes the same job; if neither
 * answers, the caller falls back to its free, no-AI answer. Nothing here counts the
 * visitor's allowance; callers do that before they get here.
 */

export type Brain = "claude" | "grok";

export type Thought = { raw: string; by: Brain };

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

/** A conversation turn that should come back as JSON, such as the design chat. */
export async function thinkChat(system: string, lines: ClaudeMessage[], userId?: string): Promise<Thought | null> {
  const messages = turnTaking(lines);
  const claude = await askClaude({ system, messages, maxTokens: 4000, effort: "low", userId });
  if (claude) return { raw: claude.text, by: "claude" };
  const grok = await completeChat([{ role: "system", content: system }, ...messages], 700, userId);
  return grok ? { raw: grok, by: "grok" } : null;
}

const WRITER =
  "You write short copy for an independent streetwear print shop. Answer with only what is asked for, in the exact format asked for, with no preamble.";

/** A one-shot writing job, counted against the visitor's daily text allowance first. */
export async function guardedText(prompt: string, maxTokens = 180, userId?: string): Promise<string | null> {
  if (!textReady()) return null;
  const { spend } = await import("./guard.server.ts");
  if (!(await spend("text", userId)).ok) return null;
  // Claude thinks before it answers, so it gets room for that on top of the short answer.
  const claude = await askClaude({
    system: WRITER,
    messages: [{ role: "user", content: prompt.slice(0, 1200) }],
    maxTokens: Math.max(1500, maxTokens),
    effort: "low",
    userId,
  });
  if (claude) return claude.text;
  return completeText(prompt, maxTokens, userId);
}
