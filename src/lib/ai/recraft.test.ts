import { describe, expect, it } from "vitest";
import { createRecraftClient, RecraftRefusal, sniff } from "./recraft.server.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

function clientWith(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const client = createRecraftClient({
    apiKey: "rc-key",
    fetch: (async (input: string | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return respond(String(input), init);
    }) as typeof fetch,
  });
  return { client, calls };
}

describe("the Recraft client", () => {
  it("posts the picture and asks for the answer inline", async () => {
    const { client, calls } = clientWith(() => Response.json({ credits: 10, image: { b64_json: b64(WEBP), image_id: "a" } }));
    const out = await client.run("removeBackground", { bytes: PNG, mime: "image/png" });
    expect(out).toEqual({ bytes: WEBP, mime: "image/webp" });
    expect(calls[0]?.url).toBe("https://external.api.recraft.ai/v1/images/removeBackground");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer rc-key");
    const form = calls[0]?.init?.body as FormData;
    expect(form.get("response_format")).toBe("b64_json");
    expect((form.get("file") as File).name).toBe("picture.png");
  });

  it("fetches a result given as a link, but only from Recraft", async () => {
    const { client } = clientWith((url) =>
      url.includes("/images/") ? Response.json({ image: { url: "https://img.recraft.ai/x.webp" } }) : new Response(WEBP),
    );
    expect((await client.run("crispUpscale", { bytes: PNG, mime: "image/png" })).mime).toBe("image/webp");
    const elsewhere = clientWith(() => Response.json({ image: { url: "https://evil.test/x.webp" } }));
    await expect(elsewhere.client.run("crispUpscale", { bytes: PNG, mime: "image/png" })).rejects.toThrow(/address/);
  });

  it("says what went wrong in plain words", async () => {
    const run = (response: Response) => clientWith(() => response).client.run("vectorize", { bytes: PNG, mime: "image/png" });
    await expect(run(new Response("nope", { status: 401 }))).rejects.toThrow(/turned the shop's key away/);
    await expect(run(new Response("nope", { status: 401 }))).rejects.toBeInstanceOf(RecraftRefusal);
    await expect(run(new Response("{}", { status: 429 }))).rejects.toThrow(/busy/);
    await expect(run(Response.json({ code: "image_too_large" }, { status: 400 }))).rejects.toThrow(/image_too_large/);
    await expect(run(Response.json({}, { status: 500 }))).rejects.toThrow(/could not clean/);
    await expect(run(Response.json({ image: {} }))).rejects.toThrow(/nothing back/);
    await expect(run(Response.json({ image: { b64_json: b64(new TextEncoder().encode("hello")) } }))).rejects.toThrow(/isn't a picture/);
  });

  it("refuses a result too big to use", async () => {
    const client = createRecraftClient({
      apiKey: "k",
      maxBytes: 4,
      fetch: (async () => Response.json({ image: { b64_json: b64(WEBP) } })) as typeof fetch,
    });
    await expect(client.run("crispUpscale", { bytes: PNG, mime: "image/png" })).rejects.toThrow(/too big/);
  });

  it("tells pictures apart by their first bytes", () => {
    expect(sniff(PNG)).toBe("image/png");
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniff(WEBP)).toBe("image/webp");
    expect(sniff(new TextEncoder().encode('<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"/>'))).toBe("image/svg+xml");
    expect(sniff(new TextEncoder().encode("<html>"))).toBeNull();
  });
});
