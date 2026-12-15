import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { claimLiveFile, fileBackends, fileSizes, openFile, putFile, removeFile, type FileBackend } from "./store.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";

// removeFile is tested as it works once the sweep is switched on; routes.int.test.ts proves it is off.
vi.mock("./limits.ts", async (original) => ({ ...(await original<typeof import("./limits.ts")>()), SWEEP_REMOVES: true }));

const base64Of = (dataUrl: string) => dataUrl.split(",")[1] ?? "";

/** The start of a JPEG: enough for its size to be read, which is all the store reads. */
function jpegBase64(width: number, height: number): string {
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03];
  return Buffer.from([0xff, 0xd8, ...sof, ...new Array(40).fill(0), 0xff, 0xd9]).toString("base64");
}

async function readAll(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(body).arrayBuffer());
}

async function row(id: string) {
  const sql = await getSql();
  const rows = await sql<{
    user_id: string;
    store: string;
    kind: string;
    byte_size: number | null;
    width: number | null;
    height: number | null;
    upload_pending: boolean;
    deleted_at: string | null;
    sweep_marked_at: string | null;
    data_base64: string;
  }>`select * from print_files where id = ${id}`;
  return rows[0];
}

/** A row written the way every file was before 0033: only the first five columns. */
async function oldRow(id: string, mime: string, base64: string, userId = "ada") {
  const sql = await getSql();
  await sql`insert into print_files (id, user_id, mime, data_base64) values (${id}, ${userId}, ${mime}, ${base64})`;
}

const OLD = "11111111-1111-4111-8111-111111111111";

beforeEach(async () => {
  await truncateAll();
  vi.restoreAllMocks();
});

describe("migration 0033", () => {
  it("gives a row written the old way the database store, the print kind and no upload in flight", async () => {
    await oldRow(OLD, "image/png", base64Of(pngDataUrl(10, 10)));
    expect(await row(OLD)).toMatchObject({
      store: "db",
      kind: "print",
      upload_pending: false,
      byte_size: null,
      width: null,
      deleted_at: null,
      sweep_marked_at: null,
    });
  });

  it("only adds: no statement in it writes, changes or drops a row", () => {
    const text = readFileSync(new URL("../../../migrations/0033_print_file_storage.sql", import.meta.url), "utf8");
    const code = text.replace(/--.*$/gm, "");
    expect(code).not.toMatch(/\b(update|insert|delete|drop|rename|truncate)\b/i);
    expect(code).not.toMatch(/alter\s+column/i);
  });
});

describe("putFile and openFile", () => {
  it.each([
    ["a PNG", "image/png", base64Of(pngDataUrl(120, 80)), 120, 80],
    ["a JPEG", "image/jpeg", jpegBase64(640, 480), 640, 480],
  ])("give back %s exactly, with its size measured", async (_what, mime, base64, width, height) => {
    const id = await putFile("ada", { mime, base64 });
    const bytes = Buffer.from(base64, "base64");
    expect(await row(id)).toMatchObject({
      user_id: "ada",
      store: "db",
      kind: "print",
      byte_size: bytes.length,
      width,
      height,
      upload_pending: false,
    });
    const file = await openFile(id);
    expect(file?.mime).toBe(mime);
    expect(file?.byteSize).toBe(bytes.length);
    expect((await readAll(file!.body)).equals(bytes)).toBe(true);
  });

  it("keeps the id it is given, so a save can name the file before it is written", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(await putFile("ada", { id, mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) })).toBe(id);
    expect(await row(id)).toBeDefined();
  });

  it("opens a row written before 0033 and reads its pixel size from its bytes", async () => {
    const png = base64Of(pngDataUrl(300, 200));
    await oldRow(OLD, "image/png", png);
    const file = await openFile(OLD);
    expect(file?.byteSize).toBe(Buffer.from(png, "base64").length);
    expect((await readAll(file!.body)).toString("base64")).toBe(png);
    expect(await fileSizes([OLD])).toEqual(new Map([[OLD, { width: 300, height: 200 }]]));
  });

  it("streams a big file in more than one piece", async () => {
    const bytes = Buffer.alloc(700_000);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 7919) % 251;
    const id = await putFile("ada", { mime: "image/png", base64: bytes.toString("base64") });
    const reader = (await openFile(id))!.body.getReader();
    const chunks: Uint8Array[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it.each([
    ["missing", async () => "33333333-3333-4333-8333-333333333333"],
    ["not an id", async () => "../etc/passwd"],
    [
      "not a picture (older rows can hold all-over recipes)",
      async () => {
        await oldRow(OLD, "application/json", Buffer.from("{}").toString("base64"));
        return OLD;
      },
    ],
    [
      "removed",
      async () => {
        const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) });
        await removeFile(id);
        return id;
      },
    ],
    [
      "still uploading",
      async () => {
        const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) });
        const sql = await getSql();
        await sql`update print_files set upload_pending = true where id = ${id}`;
        return id;
      },
    ],
    [
      "kept in a store this server has no reader for",
      async () => {
        const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) });
        const sql = await getSql();
        await sql`update print_files set store = 'elsewhere' where id = ${id}`;
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        return id;
      },
    ],
  ])("opens nothing when the file is %s", async (_what, make) => {
    expect(await openFile(await make())).toBeNull();
  });
});

describe("fileSizes", () => {
  it("reads new rows from their columns and skips ids it can't size", async () => {
    const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(50, 70)) });
    const sql = await getSql();
    // The columns win: the bytes are not read for a measured file.
    await sql`update print_files set width = 51, height = 71 where id = ${id}`;
    const sizes = await fileSizes([id, "", id, "44444444-4444-4444-8444-444444444444"]);
    expect(sizes).toEqual(new Map([[id, { width: 51, height: 71 }]]));
    expect(await fileSizes([])).toEqual(new Map());
  });
});

describe("claimLiveFile", () => {
  async function marked() {
    const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) });
    const sql = await getSql();
    await sql`update print_files set sweep_marked_at = now() - interval '3 days' where id = ${id}`;
    return id;
  }

  it("is true for the owner's live picture, and takes the sweep's mark off it", async () => {
    const id = await marked();
    expect(await claimLiveFile("ada", id)).toBe(true);
    expect((await row(id))?.sweep_marked_at).toBeNull();
  });

  it.each([
    ["another owner's file", async (id: string) => ({ id, owner: "bo" })],
    [
      "a removed file",
      async (id: string) => {
        await removeFile(id);
        return { id, owner: "ada" };
      },
    ],
    [
      "an upload still coming in",
      async (id: string) => {
        const sql = await getSql();
        await sql`update print_files set upload_pending = true where id = ${id}`;
        return { id, owner: "ada" };
      },
    ],
    [
      "a row that is not a picture",
      async (id: string) => {
        const sql = await getSql();
        await sql`update print_files set mime = 'application/json' where id = ${id}`;
        return { id, owner: "ada" };
      },
    ],
    [
      "a file of another kind",
      async (id: string) => {
        const sql = await getSql();
        await sql`update print_files set kind = 'art' where id = ${id}`;
        return { id, owner: "ada" };
      },
    ],
  ])("is false for %s, and leaves its mark alone", async (_what, make) => {
    const { id, owner } = await make(await marked());
    expect(await claimLiveFile(owner, id)).toBe(false);
    const after = await row(id);
    if (after && !after.deleted_at) expect(after.sweep_marked_at).not.toBeNull();
  });
});

describe("removeFile", () => {
  it("drops the bytes and keeps the row as a tombstone, and a second call changes nothing", async () => {
    const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) });
    expect(await removeFile(id)).toBe("removed");
    const gone = await row(id);
    expect(gone?.data_base64).toBe("");
    expect(gone?.deleted_at).not.toBeNull();
    expect(await removeFile(id)).toBeNull();
    expect((await row(id))?.deleted_at).toEqual(gone?.deleted_at);
  });

  it("removes nothing when the guard no longer holds", async () => {
    const id = await putFile("ada", { mime: "image/png", base64: base64Of(pngDataUrl(4, 4)) });
    expect(await removeFile(id, { where: "f.user_id = $2", params: ["bo"] })).toBeNull();
    expect((await row(id))?.deleted_at).toBeNull();
  });

  describe("with bytes kept in an outside store", () => {
    const FAKE = "77777777-7777-4777-8777-777777777777";
    const order: string[] = [];
    const fake: FileBackend = {
      put: async () => "",
      read: async () => new Uint8Array([1, 2, 3]),
      remove: vi.fn(async (id: string) => {
        const now = await row(id);
        order.push(now?.deleted_at ? "remove after tombstone" : "remove before tombstone");
      }),
    };

    beforeEach(async () => {
      order.length = 0;
      vi.mocked(fake.remove).mockClear();
      fileBackends.fake = fake;
      const sql = await getSql();
      await sql`insert into print_files (id, user_id, mime, data_base64, store) values (${FAKE}, 'ada', 'image/png', '', 'fake')`;
    });

    afterEach(() => {
      delete fileBackends.fake;
    });

    it("writes the tombstone first and deletes the bytes after", async () => {
      expect(await removeFile(FAKE)).toBe("removed");
      expect(order).toEqual(["remove after tombstone"]);
      expect((await row(FAKE))?.deleted_at).not.toBeNull();
    });

    it("never touches the store when the guard fails", async () => {
      expect(await removeFile(FAKE, { where: "f.user_id = $2", params: ["bo"] })).toBeNull();
      expect(fake.remove).not.toHaveBeenCalled();
      expect((await row(FAKE))?.deleted_at).toBeNull();
    });

    it("only leaks bytes when the store fails to delete them: the row is a tombstone either way", async () => {
      vi.mocked(fake.remove).mockRejectedValueOnce(new Error("store down"));
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await removeFile(FAKE)).toBe("leaked");
      expect((await row(FAKE))?.deleted_at).not.toBeNull();
      expect(await openFile(FAKE)).toBeNull();
    });

    it("leaves a row alone whose store this server can't delete from", async () => {
      delete fileBackends.fake;
      expect(await removeFile(FAKE)).toBeNull();
      expect((await row(FAKE))?.deleted_at).toBeNull();
    });
  });
});
