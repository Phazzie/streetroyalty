import { generateArt } from "@/lib/ai/art";
import type { ArtStyleId } from "@/lib/ai/art-styles";
import { fitPng, loadPixels } from "@/lib/gfx/canvas";
import { knockout } from "@/lib/gfx/effects";

export type PrintArtResult =
  | { ok: true; png: string }
  | { ok: false; kind: "unavailable" | "missed" | "limit" };

/**
 * The studio's one door to AI picture-making. Asks for one picture from a short idea and
 * hands back print art: a PNG with the white backdrop cut away, ready to sit on a garment.
 * Every studio screen that makes art calls this, so the picture provider behind it can be
 * changed here without touching a screen. Throws what the server throws (signed out, say).
 * Each call is paid and counted against the visitor's daily allowance.
 */
export async function makePrintArt(ask: { idea: string; style: ArtStyleId }): Promise<PrintArtResult> {
  const result = await generateArt({ data: { idea: ask.idea, style: ask.style } });
  if (!result.ok) return { ok: false, kind: result.kind };
  const pixels = await loadPixels(result.image, 1600);
  return { ok: true, png: fitPng(knockout(pixels)) };
}
