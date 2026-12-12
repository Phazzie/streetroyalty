import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { spentToday } from "../ai/budget.server.ts";
import { createRecraftClient, RecraftRefusal, type Picture, type RecraftClient } from "../ai/recraft.server.ts";
import { cleanUpPart, cleanUpPicture, lookAtPicture, pictureDailyCapMicroUsd, RECRAFT_PROVIDER } from "./cleanup.server.ts";
import type { CleanStep } from "./cleanup-rules.ts";
import { truncateAll } from "../../test/db.ts";
import { claudeMessage } from "../../test/fixtures/anthropic.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { pngDataUrl } from "../../test/png.ts";
import { asVisitor } from "../../test/request.ts";

/**
 * Clean-up spends the owner's Recraft credits and Claude credits, so what is counted,
 * held and settled matters as much as the picture that comes back.
 */

const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
const LOGO = pngDataUrl(600, 400);
const FACTS = { width: 600, height: 400, clearEdge: 0, plainEdge: 1, colors: 3 };

const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="M0 0h1v1z"/></svg>');

/** A Recraft stand-in that records each step and answers with a picture of the right kind. */
function fakeRecraft(options: { failOn?: CleanStep; timeOut?: CleanStep; bytes?: number } = {}) {
  const ran: { step: CleanStep; mime: string }[] = [];
  const client: RecraftClient = {
    async run(step, picture: Picture) {
      ran.push({ step, mime: picture.mime });
      if (step === options.failOn) throw new RecraftRefusal("The picture service said: busy", 503);
      if (step === options.timeOut) throw new Error("The picture service took too long.");
      if (step === "vectorize") return { bytes: SVG, mime: "image/svg+xml" };
      return { bytes: options.bytes ? new Uint8Array(options.bytes) : WEBP, mime: "image/webp" };
    },
  };
  return { client, ran };
}

function claudeSays(text: string) {
  server.use(http.post(CLAUDE_URL, () => HttpResponse.json(claudeMessage(text, { input_tokens: 1800, output_tokens: 60 }))));
}

beforeEach(async () => {
  await truncateAll();
  asVisitor("203.0.113.9");
  process.env.RECRAFT_API_KEY = "rc-test-key";
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("Claude's look", () => {
  it("shows Claude the preview with the measured facts and uses its choice", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    claudeSays('{"path":"flat","cut":true,"famous":"","say":"A red crown in a white box. I\'ll cut the box and trace it."}');
    const look = await lookAtPicture("ada", { preview: LOGO, facts: FACTS });
    expect(look).toEqual({
      ok: true,
      plan: { path: "flat", cut: true, famous: "", say: "A red crown in a white box. I'll cut the box and trace it.", by: "claude", crop: null },
      steps: ["removeBackground", "vectorize"],
    });
    const [call] = seenTo("api.anthropic.com");
    await vi.waitFor(() => expect(call?.body).not.toBe(""));
    const body = JSON.parse(call!.body);
    const content = body.messages[0].content;
    expect(content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
    expect(content[1].text).toContain("600 x 400 pixels");
    expect(body.max_tokens).toBe(1500);
  });

  it("falls back to the rules when Claude has no key", async () => {
    const look = await lookAtPicture("ada", { preview: LOGO, facts: { ...FACTS, colors: 40, plainEdge: 0.1 } });
    expect(look).toMatchObject({ ok: true, plan: { path: "photo", cut: false, by: "rules" }, steps: ["crispUpscale"] });
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("falls back to the rules when Claude's answer can't be read", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    claudeSays("It's a lovely logo!");
    expect(await lookAtPicture("ada", { preview: LOGO, facts: FACTS })).toMatchObject({ plan: { path: "flat", by: "rules" } });
  });

  it("says plainly when the picture service has no key, and spends nothing", async () => {
    delete process.env.RECRAFT_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    expect(await lookAtPicture("ada", { preview: LOGO, facts: FACTS })).toMatchObject({ ok: false, kind: "unavailable" });
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("refuses a preview that isn't a picture, or facts it can't read", async () => {
    await expect(lookAtPicture("ada", { preview: "data:text/html;base64,PGI+", facts: FACTS })).rejects.toThrow(/PNG, JPEG or WebP/);
    await expect(lookAtPicture("ada", { preview: LOGO, facts: { width: 0 } })).rejects.toThrow(/size/);
    const huge = `data:image/png;base64,${Buffer.alloc(500_000, 1).toString("base64")}`;
    await expect(lookAtPicture("ada", { preview: huge, facts: FACTS })).rejects.toThrow(/too big/);
  });

  it("stops at the day's allowance", async () => {
    for (let index = 0; index < 30; index += 1) await lookAtPicture("ada", { preview: LOGO, facts: FACTS });
    expect(await lookAtPicture("ada", { preview: LOGO, facts: FACTS })).toMatchObject({ ok: false, kind: "limit" });
  });
});

describe("the paid steps", () => {
  it("cuts the box then traces a logo, sending each result to the next step", async () => {
    const { client, ran } = fakeRecraft();
    const result = await cleanUpPicture("ada", { image: LOGO, steps: ["removeBackground", "vectorize"] }, { recraft: client });
    expect(ran).toEqual([
      { step: "removeBackground", mime: "image/png" },
      { step: "vectorize", mime: "image/webp" },
    ]);
    expect(result).toMatchObject({ ok: true, steps: ["removeBackground", "vectorize"], microUsd: 20_000 });
    expect(result.ok && result.image?.startsWith("data:image/svg+xml;base64,")).toBe(true);
    // The meter shows what it really cost: two cents.
    expect(await spentToday(RECRAFT_PROVIDER)).toBe(20_000);
  });

  it("charges only the steps that ran when one fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = fakeRecraft({ failOn: "removeBackground" });
    const result = await cleanUpPicture("ada", { image: LOGO, steps: ["crispUpscale", "removeBackground"] }, { recraft: client });
    expect(result).toEqual({ ok: false, kind: "failed", message: "That picture could not be cleaned up. Try again in a minute." });
    expect(await spentToday(RECRAFT_PROVIDER)).toBe(4_000);
  });

  it("keeps Recraft's own words in the log and tells the designer in plain words", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answer = (status: number, body: unknown) =>
      createRecraftClient({ apiKey: "rk", fetch: (async () => Response.json(body, { status })) as typeof fetch });

    const broken = await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: answer(500, { message: "internal model error" }) });
    expect(broken).toEqual({ ok: false, kind: "failed", message: "That picture could not be cleaned up. Try again in a minute." });
    expect(JSON.stringify(broken)).not.toContain("internal model error");
    expect(String(logged.mock.calls.find(([where]) => where === "recraft")?.[1])).toContain("internal model error");

    const busy = await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: answer(429, {}) });
    expect(busy).toEqual({ ok: false, kind: "failed", message: "The picture service is busy. Try again in a minute." });

    const refused = await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: answer(401, {}) });
    expect(JSON.stringify(refused)).not.toContain("key");
  });

  it("keeps the charge for a step that may have been billed before it failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = fakeRecraft({ timeOut: "removeBackground" });
    const result = await cleanUpPicture("ada", { image: LOGO, steps: ["crispUpscale", "removeBackground"] }, { recraft: client });
    expect(result).toMatchObject({ ok: false, kind: "failed" });
    expect(await spentToday(RECRAFT_PROVIDER)).toBe(14_000);
  });

  it("makes no call once today's picture budget is spent", async () => {
    process.env.AI_PICTURE_MONTHLY_USD = "0.3"; // one cent a day
    expect(pictureDailyCapMicroUsd(process.env)).toBe(10_000);
    const { client, ran } = fakeRecraft();
    expect(await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: client })).toMatchObject({ ok: true });
    expect(await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: client })).toMatchObject({
      ok: false,
      kind: "budget",
    });
    expect(ran).toHaveLength(1);
    process.env.AI_PICTURE_MONTHLY_USD = "0";
    expect(await cleanUpPicture("bo", { image: LOGO, steps: ["vectorize"] }, { recraft: client })).toMatchObject({ kind: "budget" });
  });

  it("refuses steps a plan can't make, and a picture that isn't one", async () => {
    const { client, ran } = fakeRecraft();
    await expect(cleanUpPicture("ada", { image: LOGO, steps: ["vectorize", "vectorize"] }, { recraft: client })).rejects.toThrow(
      /steps/,
    );
    await expect(cleanUpPicture("ada", { image: "https://evil.test/a.png", steps: ["vectorize"] }, { recraft: client })).rejects.toThrow(
      /PNG/,
    );
    expect(ran).toEqual([]);
  });

  it("hands back a picture too big for one answer in parts, only to its designer, then forgets it", async () => {
    // Recraft's enlarged photos come back as WebP of about 4.5 MB.
    const big = new Uint8Array(4_460_000);
    big.set(WEBP);
    for (let at = WEBP.length; at < big.length; at += 1) big[at] = at % 251;
    const client: RecraftClient = { run: async () => ({ bytes: big, mime: "image/webp" }) };
    const result = await cleanUpPicture("ada", { image: LOGO, steps: ["crispUpscale"] }, { recraft: client });
    if (!result.ok || !result.parts) throw new Error("expected parts");
    expect(result.image).toBeNull();
    expect(result.parts).toMatchObject({ count: 2, mime: "image/webp" });
    const { id } = result.parts;

    await expect(cleanUpPart("bo", { id, index: 0 })).rejects.toThrow(/gone/);
    const first = await cleanUpPart("ada", { id, index: 0 });
    const second = await cleanUpPart("ada", { id, index: 1 });
    expect(first.data.length).toBe(3_000_000);
    expect(Buffer.from(first.data + second.data, "base64").equals(Buffer.from(big))).toBe(true);
    // The last part deletes it.
    await expect(cleanUpPart("ada", { id, index: 0 })).rejects.toThrow(/gone/);
    await expect(cleanUpPart("ada", { id: "../etc", index: 0 })).rejects.toThrow(/asked for/);
    expect(await spentToday(RECRAFT_PROVIDER)).toBe(4_000);
  });

  it("won't take a picture bigger than the studio can use", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const huge = new Uint8Array(12_100_000);
    huge.set(WEBP);
    const client: RecraftClient = { run: async () => ({ bytes: huge, mime: "image/webp" }) };
    expect(await cleanUpPicture("ada", { image: LOGO, steps: ["crispUpscale"] }, { recraft: client })).toMatchObject({
      ok: false,
      kind: "failed",
    });
  });

  it("stops at the day's allowance", async () => {
    const { client } = fakeRecraft();
    for (let index = 0; index < 12; index += 1) await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: client });
    expect(await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] }, { recraft: client })).toMatchObject({ kind: "limit" });
  });

  it("needs the key", async () => {
    delete process.env.RECRAFT_API_KEY;
    expect(await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] })).toMatchObject({ ok: false, kind: "unavailable" });
  });

  it("talks to Recraft itself when the key is set", async () => {
    const asked: string[] = [];
    server.use(
      http.post("https://external.api.recraft.ai/v1/images/vectorize", async ({ request }) => {
        asked.push(request.headers.get("authorization") ?? "");
        const form = await request.formData();
        asked.push(String(form.get("response_format")), (form.get("file") as File).type);
        return HttpResponse.json({ created: 1, credits: 10, image: { b64_json: Buffer.from(SVG).toString("base64"), image_id: "x" } });
      }),
    );
    const result = await cleanUpPicture("ada", { image: LOGO, steps: ["vectorize"] });
    expect(result).toMatchObject({ ok: true, microUsd: 10_000 });
    expect(asked).toEqual(["Bearer rc-test-key", "b64_json", "image/png"]);
  });
});
