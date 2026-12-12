import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import type { IdeaCard } from "./ideas.ts";

export type IdeaCardsResult =
  | { ok: true; cards: IdeaCard[]; textLeft: number }
  | { ok: false; kind: "unavailable" | "limit" | "missed" };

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
    const [{ admit, remaining }, { listPieces }, { shelves }, { readMarkup }, ideas] = await Promise.all([
      import("../ai/guard.server.ts"),
      import("../pod/catalog.server.ts"),
      import("../pod/piece-cards.ts"),
      import("../pod/index.ts"),
      import("./ideas.ts"),
    ]);
    const verdict = await admit("text", context.userId);
    if (verdict !== "ok") return { ok: false, kind: verdict };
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
    if (pieces.length === 0) return { ok: false, kind: "missed" };
    const { thinkChat } = await import("../ai/brain.server.ts");
    const thought = await thinkChat(ideas.ideaSystemPrompt(), [
      { role: "user", content: ideas.ideaPrompt(pieces, data.idea, data.seed) },
    ], context.userId);
    const cards = thought ? ideas.parseIdeas(thought.raw, pieces) : [];
    if (cards.length === 0) return { ok: false, kind: "missed" };
    return { ok: true, cards, textLeft: await remaining("text", context.userId) };
  });
