import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

type Fail = { ok: false; kind: "unavailable" | "missed" | "limit" };

const MISSED: Fail = { ok: false, kind: "missed" };

/** Counts one paid call. Returns the refusal to send back, or null to go ahead. */
async function refuse(kind: "image", userId: string): Promise<Fail | null> {
  const { admit } = await import("./ai/guard.server.ts");
  const verdict = await admit(kind, userId);
  return verdict === "ok" ? null : { ok: false, kind: verdict };
}

function asDataImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (!value.startsWith("data:image/")) return null;
  if (value.length > 1_400_000) return null;
  return value;
}

function takeImages(values: unknown, limit: number): string[] {
  if (!Array.isArray(values)) return [];
  const images: string[] = [];
  for (const value of values) {
    const image = asDataImage(value);
    if (!image) continue;
    images.push(image);
    if (images.length >= limit) break;
  }
  return images;
}

// The one paid picture call left from the lab. Try-on on a rack piece page and the
// studio's "on a person" view use it. There is no endpoint that draws a made-up piece.

export const generateLook = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (input: {
      mode?: string;
      spoken?: string;
      baseSpoken?: string;
      characterImages?: unknown;
      clothingImages?: unknown;
      lookImage?: unknown;
    }) => ({
      mode: input?.mode === "tweak" ? ("tweak" as const) : ("look" as const),
      spoken: String(input?.spoken ?? "").trim().slice(0, 1600),
      baseSpoken: String(input?.baseSpoken ?? "").trim().slice(0, 1600),
      characterImages: takeImages(input?.characterImages, 3),
      clothingImages: takeImages(input?.clothingImages, 4),
      lookImage: asDataImage(input?.lookImage),
    }),
  )
  .handler(async ({ data, context }) => {
    if (!data.spoken) return MISSED;
    if (data.mode === "tweak" ? !data.lookImage : data.characterImages.length === 0) return MISSED;
    const refusal = await refuse("image", context.userId);
    if (refusal) return refusal;
    const { runLook } = await import("./imagine.server.ts");
    return runLook(data);
  });
