import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runArt, runLook } from "./imagine.server.ts";
import { TINY_JPEG_B64, xaiImage } from "../test/fixtures/xai.ts";
import { seen, seenTo, server } from "../test/msw/server.ts";

/**
 * The picture calls. Every one of these costs money when it reaches
 * xAI, so the tests are as much about what is NOT sent as about what is.
 */

const IMAGES = "https://api.x.ai/v1/images/generations";
const EDITS = "https://api.x.ai/v1/images/edits";
const FACE = `data:image/jpeg;base64,${TINY_JPEG_B64}`;

async function bodies(): Promise<Record<string, unknown>[]> {
  await vi.waitFor(() =>
    expect(seen.every((call) => call.method === "GET" || call.body !== "")).toBe(true),
  );
  return seenTo("api.x.ai").map((call) => (call.body ? JSON.parse(call.body) : {}));
}

beforeEach(() => {
  process.env.XAI_API_KEY = "xai-test-key";
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("making art", () => {
  it("asks for one low-cost square picture and returns it as a data image", async () => {
    server.use(http.post(IMAGES, () => HttpResponse.json(xaiImage())));
    const result = await runArt({ idea: "pink satin bomber", style: "ink" });
    expect(result).toMatchObject({ ok: true, image: `data:image/jpeg;base64,${TINY_JPEG_B64}` });
    const [body] = await bodies();
    expect(body).toMatchObject({
      model: "grok-imagine-image-2.0",
      n: 1,
      aspect_ratio: "1:1",
      resolution: "1k",
      quality: "low",
      response_format: "b64_json",
    });
    expect(String(body?.prompt)).toContain("pink satin bomber");
  });

  it("sends nothing for no words", async () => {
    expect(await runArt({ idea: "", style: "ink" })).toEqual({ ok: false, kind: "missed" });
    expect(seenTo("api.x.ai")).toEqual([]);
  });

  it("sends nothing and says unavailable without a key", async () => {
    delete process.env.XAI_API_KEY;
    expect(await runArt({ idea: "a crown", style: "ink" })).toEqual({
      ok: false,
      kind: "unavailable",
    });
    expect(seenTo("api.x.ai")).toEqual([]);
  });

  it.each([400, 404])("tries the older model once when the new one answers %s", async (status) => {
    let calls = 0;
    server.use(
      http.post(IMAGES, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ error: "unknown model" }, { status })
          : HttpResponse.json(xaiImage());
      }),
    );
    expect((await runArt({ idea: "jacket", style: "ink" })).ok).toBe(true);
    const sent = await bodies();
    expect(sent.map((body) => body.model)).toEqual([
      "grok-imagine-image-2.0",
      "grok-imagine-image",
    ]);
    expect(sent[1]).not.toHaveProperty("quality");
  });

  it.each([401, 429, 500])("does not pay for a second try when xAI answers %s", async (status) => {
    server.use(http.post(IMAGES, () => HttpResponse.json({ error: "no" }, { status })));
    expect(await runArt({ idea: "jacket", style: "ink" })).toEqual({
      ok: false,
      kind: "missed",
    });
    expect(seenTo("api.x.ai")).toHaveLength(1);
  });

  it("gives up after the fallback also fails, with two calls and no more", async () => {
    server.use(http.post(IMAGES, () => HttpResponse.json({ error: "no" }, { status: 400 })));
    expect(await runArt({ idea: "jacket", style: "ink" })).toEqual({
      ok: false,
      kind: "missed",
    });
    expect(seenTo("api.x.ai")).toHaveLength(2);
  });

  it.each([
    ["an empty result", { data: [] }],
    ["a result with no image in it", { data: [{}] }],
    ["an image link that is not https", { data: [{ url: "http://cdn.x.ai/a.jpg" }] }],
  ])("reports a miss on %s", async (_what, payload) => {
    server.use(http.post(IMAGES, () => HttpResponse.json(payload)));
    expect(await runArt({ idea: "jacket", style: "ink" })).toEqual({
      ok: false,
      kind: "missed",
    });
  });

  it("downloads a linked image and returns it inline", async () => {
    server.use(
      http.post(IMAGES, () => HttpResponse.json({ data: [{ url: "https://cdn.x.ai/a.png" }] })),
      http.get(
        "https://cdn.x.ai/a.png",
        () =>
          new HttpResponse(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }),
      ),
    );
    const result = await runArt({ idea: "jacket", style: "ink" });
    expect(result).toMatchObject({ ok: true, image: "data:image/png;base64,AQID" });
  });
});

describe("putting pieces on a person", () => {
  const look = {
    mode: "look" as const,
    spoken: "night out",
    baseSpoken: "",
    characterImages: [FACE],
    clothingImages: [FACE, FACE],
    lookImage: null,
  };

  it("sends the face and the clothes as references", async () => {
    server.use(http.post(EDITS, () => HttpResponse.json(xaiImage())));
    expect((await runLook(look)).ok).toBe(true);
    const [body] = await bodies();
    expect(body).toMatchObject({
      model: "grok-imagine-image-2.0",
      aspect_ratio: "2:3",
      quality: "low",
    });
    expect(body?.images).toHaveLength(3);
  });

  it("never sends more than five reference pictures", async () => {
    server.use(http.post(EDITS, () => HttpResponse.json(xaiImage())));
    await runLook({
      ...look,
      characterImages: [FACE, FACE, FACE],
      clothingImages: Array.from({ length: 9 }, () => FACE),
    });
    const [body] = await bodies();
    expect(body?.images).toHaveLength(5);
  });

  it.each([
    ["no face locked", { ...look, characterImages: [] }],
    ["nothing said", { ...look, spoken: "" }],
    ["a tweak with no look to tweak", { ...look, mode: "tweak" as const }],
  ])("sends nothing with %s", async (_what, input) => {
    expect(await runLook(input)).toEqual({ ok: false, kind: "missed" });
    expect(seenTo("api.x.ai")).toEqual([]);
  });
});
