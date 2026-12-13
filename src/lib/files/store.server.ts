import { getSql } from "../db.ts";
import { imageDimensions } from "../studio/validate.ts";
import { dbBackend } from "./db-store.server.ts";
import { SWEEP_REMOVES } from "./limits.ts";

/**
 * The one place print file bytes are written, read and removed. A file's id never changes,
 * whichever store holds it, so an order's signed link keeps working. Each row is read from
 * the store its `store` column names. Bytes may be removed; rows never are.
 */

export type FileKind = "print" | "art";

/** Where a file's bytes live. The database is the only store today. */
export type FileBackend = {
  /** Keeps the bytes and returns what the row holds in data_base64 ('' when they live elsewhere). */
  put(file: { id: string; mime: string; base64: string }): Promise<string>;
  read(row: { id: string; data_base64: string }): Promise<Uint8Array>;
  /** Deletes the bytes outside the row. Must be safe to call for bytes already gone. */
  remove(id: string): Promise<void>;
};

/** The stores this server reads and deletes from, by the name in the `store` column. Tests may add a fake. */
export const fileBackends: Record<string, FileBackend> = { db: dbBackend };

const ID = /^[0-9a-f-]{36}$/i;
/** Read and send in pieces this big, so a big file is never one chunk. */
const CHUNK = 256 * 1024;

function decodedLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** Keeps one file for its owner and returns its id. The given id is used when a save named it first. */
export async function putFile(
  ownerId: string,
  file: { mime: string; base64: string; kind?: FileKind; id?: string },
): Promise<string> {
  const id = file.id ?? crypto.randomUUID();
  const size = imageDimensions(file.mime, file.base64);
  const data = await dbBackend.put({ id, mime: file.mime, base64: file.base64 });
  const sql = await getSql();
  await sql`
    insert into print_files (id, user_id, mime, data_base64, store, kind, byte_size, width, height)
    values (${id}, ${ownerId}, ${file.mime}, ${data}, 'db', ${file.kind ?? "print"}, ${decodedLength(file.base64)},
      ${size?.width ?? null}, ${size?.height ?? null})
  `;
  return id;
}

/**
 * True when the file is this owner's live picture of this kind. A save calls it just before it
 * names the file again, so it also takes off any sweep mark: the file's grace starts over.
 */
export async function claimLiveFile(ownerId: string, id: string, kind: FileKind = "print"): Promise<boolean> {
  const sql = await getSql();
  const rows = await sql<{ id: string }>`
    update print_files set sweep_marked_at = null
    where id = ${id} and user_id = ${ownerId} and kind = ${kind} and mime like 'image/%'
      and not upload_pending and deleted_at is null
    returning id
  `;
  return rows.length > 0;
}

/** The pixel size of stored files. Rows kept before sizes were measured are read from the start of their bytes. */
export async function fileSizes(ids: readonly string[]): Promise<Map<string, { width: number; height: number }>> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return new Map();
  const sql = await getSql();
  const rows = await sql<{ id: string; mime: string; width: number | null; height: number | null; head: string | null }>`
    select id, mime, width, height,
      case when width is null or height is null then substr(data_base64, 1, 80000) end as head
    from print_files
    where id = any(string_to_array(${wanted.join(",")}, ','))
  `;
  const sizes = new Map<string, { width: number; height: number }>();
  for (const row of rows) {
    const size =
      row.width != null && row.height != null
        ? { width: row.width, height: row.height }
        : imageDimensions(row.mime, row.head ?? "");
    if (size) sizes.set(row.id, size);
  }
  return sizes;
}

/**
 * A stored picture as a stream. Null when it is missing, removed, still uploading, kept in a
 * store this server can't read, or not a picture (older rows can hold all-over recipes).
 */
export async function openFile(
  id: string,
): Promise<{ mime: string; byteSize: number; body: ReadableStream<Uint8Array> } | null> {
  if (!ID.test(id)) return null;
  const sql = await getSql();
  const rows = await sql<{ id: string; mime: string; store: string; data_base64: string }>`
    select id, mime, store, data_base64 from print_files
    where id = ${id} and deleted_at is null and not upload_pending and mime like 'image/%'
  `;
  const row = rows[0];
  if (!row) return null;
  const backend = fileBackends[row.store];
  if (!backend) {
    console.error("file store", { id, store: row.store });
    return null;
  }
  const bytes = await backend.read(row);
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(offset, offset + CHUNK));
      offset += CHUNK;
    },
  });
  return { mime: row.mime, byteSize: bytes.length, body };
}

/**
 * An extra condition on the row (alias `f`), with its own values numbered from $2. Raw SQL:
 * internal to src/lib/files only, and never built from anything a visitor sent.
 */
export type RemoveGuard = { where: string; params: unknown[] };

/**
 * Removes a file's bytes and keeps its row as a tombstone (data_base64 '', deleted_at set).
 * The tombstone is written first, in one statement that checks the guard, and only then does
 * the file's store delete the bytes. A guard that fails touches nothing; a store that fails to
 * delete only leaves bytes behind ("leaked"), never a live row without its bytes.
 * "removed" or "leaked" when this call made the tombstone; null when it didn't (already
 * removed, the guard failed, or no store here can delete it). Only the sweep calls it, and
 * while SWEEP_REMOVES is off it removes nothing at all.
 */
export async function removeFile(
  id: string,
  guard: RemoveGuard = { where: "true", params: [] },
): Promise<"removed" | "leaked" | null> {
  if (!SWEEP_REMOVES) return null;
  const sql = await getSql();
  const stores = `$${guard.params.length + 2}`;
  const done = await sql.query<{ store: string }>(
    `update print_files f set data_base64 = '', deleted_at = now()
     where f.id = $1 and f.deleted_at is null and f.store = any(string_to_array(${stores}, ',')) and (${guard.where})
     returning f.store`,
    [id, ...guard.params, Object.keys(fileBackends).join(",")],
  );
  const row = done[0];
  if (!row) return null;
  try {
    await fileBackends[row.store]?.remove(id);
    return "removed";
  } catch (error) {
    console.error("file store", { id, store: row.store, error: error instanceof Error ? error.message : String(error) });
    return "leaked";
  }
}
