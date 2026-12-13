import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import type { IdeaCard } from "./ideas.ts";
import type { ClaudeDay } from "../ai/claude-day-text.ts";

export type IdeaCardsResult =
  | { ok: true; cards: IdeaCard[]; textLeft: number; claudeDay?: ClaudeDay }
  | { ok: false; kind: "unavailable" | "limit" | "missed"; claudeDay?: ClaudeDay };

/**
 * Finished looks for the start screen. Claude (or Grok when Claude can't answer) gets the
 * pieces the shop prints and the designer's idea, and hands back cards the studio checks
 * before showing. One of the day's text allowance; it never spends on pictures itself.
 */
export const ideaCards = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { idea?: unknown; pieceId?: unknown; seed?: unknown } | undefined) => ({
    idea: String(input?.idea ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300),
    pieceId: /^[a-z0-9-]{1,40}$/i.test(String(input?.pieceId ?? "")) ? String(input?.pieceId) : "",
    seed: Math.min(20, Math.max(0, Math.round(Number(input?.seed ?? 0)) || 0)),
  }))
  .handler(async ({ data, context }): Promise<IdeaCardsResult> => {
    const [{ admit, giveBack, remaining }, { listPieces }, { shelves }, { readMarkup }, ideas, { studioKitFor }] = await Promise.all([
      import("../ai/guard.server.ts"),
      import("../pod/catalog.server.ts"),
      import("../pod/piece-cards.ts"),
      import("../pod/index.ts"),
      import("./ideas.ts"),
      import("./studio-kit.server.ts"),
    ]);
    // One moment for the count and any give-back, so a call that spans midnight gives back to its own day.
    const counted = new Date();
    const verdict = await admit("text", context.userId, counted);
    if (verdict !== "ok") {
      const { claudeDayField } = await import("../ai/claude-day.server.ts");
      return { ok: false, kind: verdict, ...(await claudeDayField(context.userId)) };
    }
    let summaries: Awaited<ReturnType<typeof listPieces>> = [];
    try {
      summaries = await listPieces();
    } catch (error) {
      // The house pieces are still there if the catalog can't be read.
      console.error("idea cards: pieces", error);
    }
    const pieces = ideas.promptPieces(
      shelves(summaries, readMarkup(process.env), { labels: process.env.POD_MODE?.trim().toLowerCase() === "sandbox" }).flatMap(
        (shelf) => shelf.pieces,
      ),
      data.pieceId,
    );
    if (pieces.length === 0) {
      // Nothing was asked, so the use comes back.
      await giveBack("text", context.userId, counted);
      const { claudeDayField } = await import("../ai/claude-day.server.ts");
      return { ok: false, kind: "missed", ...(await claudeDayField(context.userId)) };
    }
    const { thinkChat } = await import("../ai/brain.server.ts");
    // The designer's own stamps, looked up here, never taken from the browser.
    const kit = await studioKitFor(context.userId, { name: false });
    const { thought, billed } = await thinkChat(
      ideas.ideaSystemPrompt(kit),
      [{ role: "user", content: ideas.ideaPrompt(pieces, data.idea, data.seed) }],
      context.userId,
      (raw) => ideas.parseIdeas(raw, pieces, kit).length > 0,
    );
    const cards = thought ? ideas.parseIdeas(thought.raw, pieces, kit) : [];
    const { claudeDayField } = await import("../ai/claude-day.server.ts");
    if (cards.length === 0) {
      // Nothing billed, nothing counted. A billed answer that won't parse keeps its use.
      if (!billed) await giveBack("text", context.userId, counted);
      return { ok: false, kind: "missed", ...(await claudeDayField(context.userId)) };
    }
    return {
      ok: true,
      cards,
      textLeft: await remaining("text", context.userId),
      ...(await claudeDayField(context.userId)),
    };
  });
