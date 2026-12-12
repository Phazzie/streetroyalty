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

export type DesignChatResult =
  | { ok: true; reply: string; ops: ChatOp[]; textLeft: number }
  | { ok: false; kind: "unavailable" | "limit" | "missed" | "bad" };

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
    const { admit, remaining } = await import("./guard.server.ts");
    const verdict = await admit("text", context.userId);
    if (verdict !== "ok") return { ok: false, kind: verdict };
    const [{ thinkChat }, { studioKitFor }] = await Promise.all([
      import("./brain.server.ts"),
      import("../studio/studio-kit.server.ts"),
    ]);
    // The designer's own stamps, looked up here, never taken from the browser.
    const kit = await studioKitFor(context.userId, { name: false });
    const thought = await thinkChat(systemPrompt(kit), [
      ...data.history.map((line) => ({ role: line.role, content: line.text })),
      { role: "user" as const, content: turnPrompt(data.context, data.message) },
    ], context.userId);
    const answer = thought ? parseAnswer(thought.raw, kit) : null;
    if (!answer) return { ok: false, kind: "missed" };
    return { ok: true, ...answer, textLeft: await remaining("text", context.userId) };
  });

/** What this visitor has left today, for the chat to show before anything is spent. */
export const aiAllowance = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { providerReady, remaining } = await import("./guard.server.ts");
    const live = providerReady("text");
    if (!live) return { live, text: 0, image: 0 };
    const [text, image] = await Promise.all([
      remaining("text", context.userId),
      providerReady("image") ? remaining("image", context.userId) : Promise.resolve(0),
    ]);
    return { live, text, image };
  });
