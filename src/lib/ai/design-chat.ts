import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import {
  cleanContext,
  cleanHistory,
  parseAnswer,
  systemPrompt,
  turnPrompt,
  type ChatOp,
} from "../studio/chat.ts";
import type { ClaudeDay } from "./claude-day-text.ts";

export type DesignChatResult =
  | { ok: true; reply: string; ops: ChatOp[]; textLeft: number; claudeDay?: ClaudeDay }
  | { ok: false; kind: "unavailable" | "limit" | "missed" | "bad"; claudeDay?: ClaudeDay };

/**
 * One turn of the design chat. The designer's words and a summary of the design go to
 * Claude (or Grok when Claude can't answer), and a checked list of edits comes back for the studio to apply. Counted
 * against the daily text cap; it never spends on pictures itself.
 */
export const designChat = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { message?: string; context?: unknown; history?: unknown } | undefined) => ({
    message: String(input?.message ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500),
    context: cleanContext(input?.context),
    history: cleanHistory(input?.history),
  }))
  .handler(async ({ data, context }): Promise<DesignChatResult> => {
    if (!data.message || !data.context) return { ok: false, kind: "bad" };
    const { admit, giveBack, remaining } = await import("./guard.server.ts");
    // One moment for the count and any give-back, so a turn that spans midnight gives back to its own day.
    const counted = new Date();
    const verdict = await admit("text", context.userId, counted);
    if (verdict !== "ok") {
      const { claudeDayField } = await import("./claude-day.server.ts");
      return { ok: false, kind: verdict, ...(await claudeDayField(context.userId)) };
    }
    const [{ thinkChat }, { studioKitFor }] = await Promise.all([
      import("./brain.server.ts"),
      import("../studio/studio-kit.server.ts"),
    ]);
    // The designer's own stamps, looked up here, never taken from the browser.
    const kit = await studioKitFor(context.userId, { name: false });
    const { thought, billed } = await thinkChat(
      systemPrompt(kit),
      [
        ...data.history.map((line) => ({ role: line.role, content: line.text })),
        { role: "user" as const, content: turnPrompt(data.context, data.message) },
      ],
      context.userId,
      (raw) => parseAnswer(raw, kit) !== null,
    );
    const answer = thought ? parseAnswer(thought.raw, kit) : null;
    const { claudeDayField } = await import("./claude-day.server.ts");
    if (!answer) {
      // Nothing billed, nothing counted. A billed answer that won't parse keeps its use.
      if (!billed) await giveBack("text", context.userId, counted);
      return { ok: false, kind: "missed", ...(await claudeDayField(context.userId)) };
    }
    return {
      ok: true,
      ...answer,
      textLeft: await remaining("text", context.userId),
      ...(await claudeDayField(context.userId)),
    };
  });

/** What this visitor has left today, for the chat to show before anything is spent. */
export const aiAllowance = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { providerReady, remaining } = await import("./guard.server.ts");
    const live = providerReady("text");
    // `pictures` is false when there is no picture key, so nobody is told they used them up.
    const pictures = providerReady("image");
    if (!live) return { live, text: 0, image: 0, pictures };
    const [text, image] = await Promise.all([
      remaining("text", context.userId),
      pictures ? remaining("image", context.userId) : Promise.resolve(0),
    ]);
    return { live, text, image, pictures };
  });
