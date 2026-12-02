import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import {
  localLines,
  localPrintNote,
  parseLines,
  parsePrintNote,
  parseTerms,
  searchTerms,
} from "@/lib/ai/local";

export const suggestLines = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { seed?: string } | undefined) => ({
    seed: String(input?.seed ?? "").slice(0, 80),
  }))
  .handler(async ({ data, context }) => {
    const fallback = localLines(data.seed);
    const { guardedText } = await import("./grok.server.ts");
    const raw = await guardedText(
      `Write 3 short streetwear lines for a shirt print, one per line, no quotes, under 24 characters. Theme: ${data.seed || "night"}.`,
      80,
      context.userId,
    );
    const parsed = raw ? parseLines(raw) : [];
    return {
      lines: parsed.length > 0 ? parsed : fallback,
      source: parsed.length > 0 ? ("grok" as const) : ("local" as const),
    };
  });

export const printNote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { placement?: string; product?: string } | undefined) => ({
    placement: String(input?.placement ?? "front").slice(0, 40),
    product: String(input?.product ?? "piece").slice(0, 80),
  }))
  .handler(async ({ data, context }) => {
    const fallback = localPrintNote(data.placement, data.product);
    const { guardedText } = await import("./grok.server.ts");
    const raw = await guardedText(
      `One sentence of practical print advice for a ${data.placement} graphic on a ${data.product}. No hashtags.`,
      80,
      context.userId,
    );
    const note = raw ? parsePrintNote(raw) : null;
    return { note: note ?? fallback, source: note ? ("grok" as const) : ("local" as const) };
  });

export const vibeTerms = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { query?: string } | undefined) => ({
    query: String(input?.query ?? "").slice(0, 120),
  }))
  .handler(async ({ data, context }) => {
    const fallback = searchTerms(data.query);
    if (!data.query.trim()) return { terms: [] as string[], source: "local" as const };
    const { guardedText } = await import("./grok.server.ts");
    const raw = await guardedText(
      `Turn this shop search into up to 4 product words a catalog title might contain (tee, hoodie, hat, dress, pink, black). Comma-separated, no sentences. Query: ${data.query}`,
      40,
      context.userId,
    );
    const parsed = raw ? parseTerms(raw) : [];
    return {
      terms: parsed.length > 0 ? parsed : fallback,
      source: parsed.length > 0 ? ("grok" as const) : ("local" as const),
    };
  });
