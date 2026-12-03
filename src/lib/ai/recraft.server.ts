import type { CleanStep } from "../studio/cleanup-rules.ts";

/**
 * The studio's door to Recraft's picture tools: cut the backdrop out, trace a flat
 * picture into a vector, and sharpen and enlarge a photo. Each call sends one picture
 * and gets one back as bytes. Money is held and settled by the caller; this only talks
 * to Recraft, and throws a plain sentence when Recraft says no.
 *
 * Checked live on Dec 3 2026: each is a multipart POST of `file` and `response_format`,
 * answering {created, credits, image: {b64_json, image_id}}. Cutting the backdrop gives a
 * WebP with transparency at the same size; tracing gives SVG; enlarging gives a WebP four
 * times bigger with no transparency (see-through parts turn white).
 */

/** Fixed, so a stray environment variable can never send the shop's pictures or its key elsewhere. */
const RECRAFT_API = "https://external.api.recraft.ai/v1";

const PATHS: Record<CleanStep, string> = {
  removeBackground: "/images/removeBackground",
  vectorize: "/images/vectorize",
  crispUpscale: "/images/crispUpscale",
};

/** Where Recraft serves its results from. A result anywhere else is not fetched. */
const RESULT_HOSTS = /^(img|images|cdn)\.recraft\.ai$|\.recraft\.ai$/;

export type Picture = { bytes: Uint8Array; mime: string };

export type RecraftClient = {
  run(step: CleanStep, picture: Picture): Promise<Picture>;
};

export function recraftKey(): string | undefined {
  const value = process.env.RECRAFT_API_KEY?.trim();
  return value ? value : undefined;
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

function reason(status: number, body: unknown): string {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const nested = record.error && typeof record.error === "object" ? (record.error as Record<string, unknown>) : {};
  const text = String(nested.message ?? record.message ?? record.detail ?? record.code ?? "").trim();
  if (status === 429) return "The picture service is busy. Try again in a minute.";
  if (status === 401 || status === 403) return "The picture service turned the shop's key away.";
  return text ? `The picture service said: ${text.slice(0, 160)}` : "The picture service could not clean that one up.";
}

/** Sniffs a result's type from its first bytes, since a CDN's content type can't be trusted. */
export function sniff(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45)
    return "image/webp";
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  return null;
}

/**
 * Recraft turned the request away, so nothing was charged. Any other failure (a timeout,
 * a result the shop can't use) may come after the work was done and billed.
 */
export class RecraftRefusal extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "RecraftRefusal";
    this.status = status;
  }
}

export function createRecraftClient(options: {
  apiKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Largest result accepted, in bytes. */
  maxBytes?: number;
}): RecraftClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 90_000;
  const maxBytes = options.maxBytes ?? 12_000_000;

  async function readResult(json: unknown): Promise<Picture> {
    const image = json && typeof json === "object" ? (json as { image?: { b64_json?: unknown; url?: unknown } }).image : undefined;
    let bytes: Uint8Array | null = null;
    if (typeof image?.b64_json === "string" && image.b64_json) {
      bytes = new Uint8Array(Buffer.from(image.b64_json, "base64"));
    } else if (typeof image?.url === "string") {
      const url = new URL(image.url);
      if (url.protocol !== "https:" || !RESULT_HOSTS.test(url.hostname)) {
        throw new Error("The picture service answered from an address the shop doesn't use.");
      }
      const response = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error("The cleaned-up picture could not be fetched.");
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (!bytes || bytes.length === 0) throw new Error("The picture service sent nothing back.");
    if (bytes.length > maxBytes) throw new Error("The cleaned-up picture came back too big to use.");
    const mime = sniff(bytes);
    if (!mime) throw new Error("The picture service sent back something that isn't a picture.");
    return { bytes, mime };
  }

  return {
    async run(step, picture) {
      const form = new FormData();
      const name = `picture.${EXTENSIONS[picture.mime] ?? "png"}`;
      form.append("file", new Blob([picture.bytes as BlobPart], { type: picture.mime }), name);
      form.append("response_format", "b64_json");
      const response = await doFetch(`${RECRAFT_API}${PATHS[step]}`, {
        method: "POST",
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
      let json: unknown = null;
      try {
        json = await response.json();
      } catch {
        json = null;
      }
      if (!response.ok) throw new RecraftRefusal(reason(response.status, json), response.status);
      return readResult(json);
    },
  };
}
