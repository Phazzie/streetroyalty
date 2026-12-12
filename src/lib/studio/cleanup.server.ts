import { reserveSpend, settleSpend } from "../ai/budget.server.ts";
import { askClaude, type ClaudeImage } from "../ai/claude.server.ts";
import { count } from "../ai/guard.server.ts";
import { getSql } from "../db.ts";
import { createRecraftClient, RecraftRefusal, recraftKey, type Picture, type RecraftClient } from "../ai/recraft.server.ts";
import {
  cleanFacts,
  cleanSteps,
  LOOK_SYSTEM,
  lookPrompt,
  parsePlan,
  planCost,
  planSteps,
  rulesPlan,
  type CleanPlan,
  type CleanStep,
  type PictureFacts,
} from "./cleanup-rules.ts";
import { PublicError } from "../errors.ts";

/**
 * "Clean it up" in two calls. First Claude looks at a small preview and picks a path;
 * then, with the picture sized for that path, Recraft does the paid steps. Each call is
 * counted against the designer's day, and the steps against the site's picture budget,
 * before anything is spent.
 */

export const RECRAFT_PROVIDER = "recraft";

/** Largest picture taken, decoded. Vercel takes 4.5 MB a request, and base64 adds a third. */
const MAX_PICTURE_BYTES = 3_000_000;
/** Largest preview Claude is shown, decoded. */
const MAX_PREVIEW_BYTES = 400_000;
/** Largest cleaned picture taken from the picture service. */
const MAX_RESULT_BYTES = 12_000_000;
/** Largest cleaned picture sent back in the same answer; a bigger one is fetched in parts. */
const MAX_INLINE_BYTES = 2_900_000;
/** Characters of base64 in one part: about 2.25 MB of picture, well under Vercel's 4.5 MB. */
export const PART_CHARS = 3_000_000;

/** Looks and clean-ups per designer and for the whole site, per day. */
export const LOOK_CAP = { visitor: 30, global: 600 };
export const CLEAN_CAP = { visitor: 12, global: 300 };

/** Default monthly picture budget in dollars; AI_PICTURE_MONTHLY_USD changes it, 0 turns it off. */
export const DEFAULT_PICTURE_MONTHLY_USD = 30;

export function pictureDailyCapMicroUsd(env: Record<string, string | undefined>): number {
  const raw = env.AI_PICTURE_MONTHLY_USD?.trim();
  let monthly = DEFAULT_PICTURE_MONTHLY_USD;
  if (raw) {
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) monthly = Math.min(1000, value);
  }
  return Math.floor((monthly / 30) * 1_000_000);
}

type Refusal = { ok: false; kind: "unavailable" | "limit" | "budget" | "failed"; message: string };

export type LookResult = { ok: true; plan: CleanPlan; steps: CleanStep[] } | Refusal;

export type CleanResult =
  | {
      ok: true;
      steps: CleanStep[];
      /** What the steps cost at list price, in millionths of a dollar. */
      microUsd: number;
      /** The cleaned picture as a data URL: SVG for a traced logo, otherwise PNG, JPEG or WebP. */
      image: string | null;
      /** When the picture is too big for one answer: where to fetch it, part by part. */
      parts: { id: string; count: number; mime: string } | null;
    }
  | Refusal;

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

function decode(dataUrl: unknown, maxBytes: number, what: string): Picture {
  const match = typeof dataUrl === "string" ? DATA_URL.exec(dataUrl) : null;
  if (!match) throw new PublicError(`The ${what} has to be a PNG, JPEG or WebP.`);
  const bytes = new Uint8Array(Buffer.from(match[2], "base64"));
  if (bytes.length === 0) throw new PublicError(`The ${what} is empty.`);
  if (bytes.length > maxBytes) throw new PublicError(`The ${what} is too big. Use a smaller one.`);
  return { bytes, mime: match[1] };
}

const toDataUrl = (picture: Picture) => `data:${picture.mime};base64,${Buffer.from(picture.bytes).toString("base64")}`;

const NO_KEY: Refusal = {
  ok: false,
  kind: "unavailable",
  message: "Clean-up needs the picture service's key, which this shop hasn't set yet.",
};

/** Claude's look at the picture, or the rules' guess when Claude can't help. */
export async function choosePlan(facts: PictureFacts, preview: Picture, userId?: string): Promise<CleanPlan> {
  const image: ClaudeImage = {
    mediaType: preview.mime as ClaudeImage["mediaType"],
    data: Buffer.from(preview.bytes).toString("base64"),
  };
  const answer = await askClaude({
    system: LOOK_SYSTEM,
    messages: [{ role: "user", content: lookPrompt(facts) }],
    images: [image],
    maxTokens: 1500,
    effort: "low",
    userId,
  });
  return (answer ? parsePlan(answer.text, facts) : null) ?? rulesPlan(facts);
}

/** Step one: what the picture is and what will be done to it. Costs a Claude look, no pictures. */
export async function lookAtPicture(userId: string, input: { preview?: unknown; facts?: unknown }): Promise<LookResult> {
  const preview = decode(input.preview, MAX_PREVIEW_BYTES, "preview");
  const facts = cleanFacts(input.facts);
  if (!facts) throw new PublicError("The picture's size could not be read.");
  if (!recraftKey()) return NO_KEY;
  if (!(await count("clean-look", LOOK_CAP, userId)).ok) {
    return { ok: false, kind: "limit", message: "That's today's clean-ups used up. They come back tomorrow." };
  }
  const plan = await choosePlan(facts, preview, userId);
  return { ok: true, plan, steps: planSteps(plan, facts) };
}

/** Step two: the paid steps, on a picture the studio sized for them. */
export async function cleanUpPicture(
  userId: string,
  input: { image?: unknown; steps?: unknown },
  deps: { recraft?: RecraftClient | null; now?: Date } = {},
): Promise<CleanResult> {
  const picture = decode(input.image, MAX_PICTURE_BYTES, "picture");
  const steps = cleanSteps(input.steps);
  if (!steps) throw new PublicError("Those clean-up steps aren't ones the studio makes.");

  const key = recraftKey();
  const recraft = deps.recraft !== undefined ? deps.recraft : key ? createRecraftClient({ apiKey: key }) : null;
  if (!recraft) return NO_KEY;
  if (!(await count("clean", CLEAN_CAP, userId)).ok) {
    return { ok: false, kind: "limit", message: "That's today's clean-ups used up. They come back tomorrow." };
  }

  const hold = planCost(steps);
  const now = deps.now ?? new Date();
  if (!(await reserveSpend(RECRAFT_PROVIDER, hold, pictureDailyCapMicroUsd(process.env), now))) {
    return { ok: false, kind: "budget", message: "The shop's picture budget for today is spent. Try again tomorrow." };
  }
  let spent = 0;
  let current = picture;
  try {
    for (const step of steps) {
      try {
        current = await recraft.run(step, current);
      } catch (error) {
        // Only a refusal is sure to be free. A timeout or an unusable answer may have been
        // billed already, so the meter keeps that step's cost.
        if (!(error instanceof RecraftRefusal)) spent += planCost([step]);
        throw error;
      }
      spent += planCost([step]);
    }
    if (current.bytes.length > MAX_RESULT_BYTES) {
      return { ok: false, kind: "failed", message: "The cleaned-up picture came back too big. Try a smaller one." };
    }
    console.info("recraft", { steps, cents: spent / 10_000, bytes: current.bytes.length });
    if (current.bytes.length <= MAX_INLINE_BYTES) return { ok: true, steps, microUsd: spent, image: toDataUrl(current), parts: null };
    return { ok: true, steps, microUsd: spent, image: null, parts: await holdResult(userId, current) };
  } catch (error) {
    // Recraft's own words, and "turned the shop's key away", go to the log only.
    console.error("recraft", error);
    const busy = error instanceof RecraftRefusal && error.status === 429;
    return {
      ok: false,
      kind: "failed",
      message: busy ? "The picture service is busy. Try again in a minute." : "That picture could not be cleaned up. Try again in a minute.",
    };
  } finally {
    await settleSpend(RECRAFT_PROVIDER, hold, spent, now);
  }
}

/** Keeps a big result for the studio to fetch in parts, and sweeps old ones. */
async function holdResult(userId: string, picture: Picture): Promise<{ id: string; count: number; mime: string }> {
  const data = Buffer.from(picture.bytes).toString("base64");
  const id = crypto.randomUUID();
  const sql = await getSql();
  await sql`delete from clean_results where created_at < now() - interval '1 hour'`;
  await sql`insert into clean_results (id, user_id, mime, data) values (${id}, ${userId}, ${picture.mime}, ${data})`;
  return { id, count: Math.ceil(data.length / PART_CHARS), mime: picture.mime };
}

/**
 * One part of a held result, as base64. Only the designer it was made for can read it,
 * and it is deleted once the last part has gone.
 */
export async function cleanUpPart(userId: string, input: { id?: unknown; index?: unknown }): Promise<{ data: string }> {
  const id = typeof input.id === "string" && /^[0-9a-f-]{36}$/.test(input.id) ? input.id : null;
  const index = Number(input.index);
  if (!id || !Number.isInteger(index) || index < 0) throw new PublicError("That part of the picture isn't one the studio asked for.");
  const sql = await getSql();
  const rows = await sql<{ part: string; size: number }>`
    select substr(data, ${index * PART_CHARS + 1}, ${PART_CHARS}) as part, length(data) as size
    from clean_results where id = ${id} and user_id = ${userId}
  `;
  const row = rows[0];
  if (!row || !row.part) throw new PublicError("That cleaned-up picture has gone. Clean it up again.");
  if ((index + 1) * PART_CHARS >= Number(row.size)) await sql`delete from clean_results where id = ${id}`;
  return { data: row.part };
}
