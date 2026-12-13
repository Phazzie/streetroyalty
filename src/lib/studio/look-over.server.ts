import type { ClaudeDay } from "../ai/claude-day-text.ts";
import { askClaudeTry, claudeReady, type ClaudeImage } from "../ai/claude.server.ts";
import { admit, giveBack, remaining } from "../ai/guard.server.ts";
import {
  lookOverPrompt,
  lookOverSystemPrompt,
  parseLookOver,
  type LayerFact,
  type LookFacts,
  type LookOver,
  type SpotFact,
} from "./look-over.ts";

/**
 * Claude's look over a finished piece. One of the designer's daily text asks; it never
 * spends on pictures. When Claude can't look (no key, today's budget spent, refused),
 * the studio keeps its free checks and its plain listing.
 */

export type LookOverResult =
  | ({ ok: true; textLeft: number; claudeDay?: ClaudeDay } & LookOver)
  | { ok: false; kind: "unavailable" | "limit" | "missed"; claudeDay?: ClaudeDay };

/** Largest picture of one spot, decoded. */
const MAX_PICTURE_BYTES = 400_000;
/** One per printed spot: the house blanks print on up to four. */
export const MAX_PICTURES = 4;
const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

export function readPictures(input: unknown): ClaudeImage[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error("There is no picture of the piece to look at.");
  return input.slice(0, MAX_PICTURES).map((entry) => {
    const match = typeof entry === "string" ? DATA_URL.exec(entry) : null;
    if (!match) throw new Error("The picture of the piece has to be a PNG, JPEG or WebP.");
    if (Buffer.byteLength(match[2]!, "base64") > MAX_PICTURE_BYTES) throw new Error("The picture of the piece is too big.");
    return { mediaType: match[1] as ClaudeImage["mediaType"], data: match[2]! };
  });
}

const text = (value: unknown, max: number) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const share = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(Math.min(1.5, Math.max(-0.5, number)) * 100) / 100 : 0.5;
};
const size = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(Math.min(100, Math.max(0, number)) * 10) / 10 : 0;
};

/** The facts the browser sent, rebuilt field by field so nothing else reaches the prompt. */
export function readFacts(input: unknown): LookFacts {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const spots: SpotFact[] = (Array.isArray(row.spots) ? row.spots.slice(0, 4) : []).map((entry) => {
    const spot = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const layers: LayerFact[] = (Array.isArray(spot.layers) ? spot.layers.slice(0, 8) : []).map((item) => {
      const layer = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const words = layer.kind === "words";
      const dpi = Number(layer.dpi);
      return {
        id: text(layer.id, 40),
        kind: words ? "words" : "picture",
        ...(words ? { text: text(layer.text, 80), font: text(layer.font, 40) } : {}),
        ...(words && /^#[0-9a-f]{6}$/i.test(String(layer.color)) ? { color: String(layer.color) } : {}),
        x: share(layer.x),
        y: share(layer.y),
        widthIn: size(layer.widthIn),
        heightIn: size(layer.heightIn),
        ...(!words && Number.isFinite(dpi) && dpi > 0 ? { dpi: Math.round(Math.min(2000, dpi)) } : {}),
      };
    });
    return {
      placement: text(spot.placement, 40),
      title: text(spot.title, 40),
      widthIn: size(spot.widthIn),
      heightIn: size(spot.heightIn),
      layers: layers.filter((layer) => layer.id),
    };
  });
  return {
    piece: text(row.piece, 80),
    color: text(row.color, 40),
    title: text(row.title, 60),
    spots: spots.filter((spot) => spot.placement && spot.layers.length > 0),
    found: (Array.isArray(row.found) ? row.found.slice(0, 12) : []).map((item) => text(item, 160)).filter(Boolean),
  };
}

export async function lookOverPiece(userId: string, input: { pictures?: unknown; facts?: unknown }): Promise<LookOverResult> {
  const pictures = readPictures(input.pictures);
  const facts = readFacts(input.facts);
  if (facts.spots.length === 0) throw new Error("There is nothing on the piece to look at.");
  const { claudeDayField } = await import("../ai/claude-day.server.ts");
  if (!claudeReady()) return { ok: false, kind: "unavailable" };
  // One moment for the count and any give-back, so a look that spans midnight gives back to its own day.
  const counted = new Date();
  const verdict = await admit("text", userId, counted);
  if (verdict !== "ok") return { ok: false, kind: verdict, ...(await claudeDayField(userId)) };
  const tried = await askClaudeTry({
    system: lookOverSystemPrompt(),
    messages: [{ role: "user", content: lookOverPrompt(facts) }],
    images: pictures,
    maxTokens: 2500,
    effort: "low",
    userId,
  });
  const answer = tried.answer;
  const layers = new Map(facts.spots.flatMap((spot) => spot.layers.map((layer) => [layer.id, spot.placement] as const)));
  const look = answer ? parseLookOver(answer.text, { layers, firstSpot: facts.spots[0]!.placement }) : null;
  if (!look) {
    // Nothing billed, nothing counted. A billed answer that won't parse keeps its use.
    if (!tried.billed) await giveBack("text", userId, counted);
    return { ok: false, kind: "missed", ...(await claudeDayField(userId)) };
  }
  return { ok: true, ...look, textLeft: await remaining("text", userId), ...(await claudeDayField(userId)) };
}
