import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { printFileToken, SANDBOX_PRINT_SECRET } from "../pod/print-access.ts";
import { Route as cronRoute } from "@/routes/api/cron/files.ts";
import { Route as printFileRoute } from "@/routes/api/print-files/$id.ts";
import { dbBackend } from "./db-store.server.ts";
import { SWEEP_REMOVES } from "./limits.ts";
import { putFile, removeFile } from "./store.server.ts";
import { sweepFiles } from "./sweep.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedUser } from "../../test/seed.ts";

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;
const handlerOf = (route: unknown) =>
  (route as { options: { server: { handlers: { GET: Handler } } } }).options.server.handlers.GET;

const PNG = pngDataUrl(30, 40).split(",")[1] ?? "";
const SECRET = "a-long-cron-secret-123";

const cron = (authorization?: string) =>
  handlerOf(cronRoute)({
    request: new Request("https://streetroyalty.test/api/cron/files", { headers: authorization ? { authorization } : {} }),
    params: {},
  });

const printFile = (id: string, token: string | null = printFileToken(id, SANDBOX_PRINT_SECRET)) =>
  handlerOf(printFileRoute)({
    request: new Request(`https://streetroyalty.test/api/print-files/${id}${token === null ? "" : `?token=${token}`}`),
    params: { id },
  });

/** A file nothing names, marked by a run more than a day ago: the next run would remove it if it removed anything. */
async function ripeFile() {
  const id = await putFile("ada", { mime: "image/png", base64: PNG });
  const sql = await getSql();
  await sql`update print_files set created_at = now() - interval '5 days', sweep_marked_at = now() - interval '2 days' where id = ${id}`;
  return id;
}

async function bytesOf(id: string) {
  const sql = await getSql();
  const rows = await sql<{ data_base64: string; deleted_at: string | null }>`select data_base64, deleted_at from print_files where id = ${id}`;
  return rows[0];
}

const saved = process.env.CRON_SECRET;

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
});

afterEach(() => {
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = saved;
});

describe("while the sweep only reports", () => {
  it("is switched off in the code", () => {
    expect(SWEEP_REMOVES).toBe(false);
  });

  it("removes no bytes, from the daily route or a direct run, and says what it would remove", async () => {
    const id = await ripeFile();
    const remove = vi.spyOn(dbBackend, "remove");
    process.env.CRON_SECRET = SECRET;

    const response = await cron(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    const raw = await response.text();
    const report = JSON.parse(raw);
    expect(report).toMatchObject({
      removes: false,
      wouldRemove: { count: 1, oldestId: id, bytes: Buffer.from(PNG, "base64").length },
      removed: { count: 0, bytes: 0, oldestId: null },
    });
    expect(raw).not.toContain(PNG.slice(0, 40));

    const direct = await sweepFiles({ limit: 500, deadline: Date.now() + 60_000 });
    expect(direct.removed.count).toBe(0);
    expect(await removeFile(id)).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    expect(await bytesOf(id)).toEqual({ data_base64: PNG, deleted_at: null });
    expect((await printFile(id)).status).toBe(200);
  });
});

describe("GET /api/cron/files", () => {
  it("runs daily from one schedule beside the catalog's", () => {
    const config = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8"));
    expect(config.schedules).toEqual({
      "catalog-sync": { schedule: "0 9 * * *", path: "/api/cron/catalog", requestMethod: "GET" },
      "file-sweep": { schedule: "30 9 * * *", path: "/api/cron/files", requestMethod: "GET" },
      "house-price-drift": { schedule: "0 10 * * *", path: "/api/cron/house-prices", requestMethod: "GET" },
    });
  });

  it("refuses everything while CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    expect((await cron("Bearer ")).status).toBe(401);
    expect((await cron()).status).toBe(401);
  });

  it("answers only the scheduler's secret", async () => {
    process.env.CRON_SECRET = SECRET;
    expect((await cron("Bearer wrong")).status).toBe(401);
    expect((await cron(SECRET)).status).toBe(401);
    const response = await cron(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ removes: false, kept: { young: { count: 0 } } });
  });
});

describe("GET /api/print-files/:id", () => {
  it("streams the bytes with today's headers and their length", async () => {
    const id = await putFile("ada", { mime: "image/png", base64: PNG });
    const response = await printFile(id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("content-length")).toBe(String(Buffer.from(PNG, "base64").length));
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(Buffer.from(await response.arrayBuffer()).toString("base64")).toBe(PNG);
  });

  it.each([
    ["a wrong token", async () => ({ id: await putFile("ada", { mime: "image/png", base64: PNG }), token: "nope" })],
    ["no token", async () => ({ id: await putFile("ada", { mime: "image/png", base64: PNG }), token: null })],
    ["a missing id", async () => ({ id: "55555555-5555-4555-8555-555555555555", token: undefined })],
    [
      "a removed file",
      async () => {
        const id = await putFile("ada", { mime: "image/png", base64: PNG });
        const sql = await getSql();
        await sql`update print_files set data_base64 = '', deleted_at = now() where id = ${id}`;
        return { id, token: undefined };
      },
    ],
    [
      "a row that is not a picture",
      async () => {
        const id = "66666666-6666-4666-8666-666666666666";
        const sql = await getSql();
        await sql`insert into print_files (id, user_id, mime, data_base64) values (${id}, 'ada', 'application/json', 'e30=')`;
        return { id, token: undefined };
      },
    ],
    [
      "an upload still coming in",
      async () => {
        const id = await putFile("ada", { mime: "image/png", base64: PNG });
        const sql = await getSql();
        await sql`update print_files set upload_pending = true where id = ${id}`;
        return { id, token: undefined };
      },
    ],
  ])("answers a plain 404 for %s", async (_what, make) => {
    const { id, token } = await make();
    const response = await printFile(id, token);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not found");
  });
});
