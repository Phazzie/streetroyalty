import type { FileBackend } from "./store.server.ts";

/**
 * Files kept in Postgres, in the row itself, as base64 text: the format every file has had.
 * Removing the bytes is the tombstone itself (store.server.ts empties data_base64), so there is
 * nothing to delete first.
 */
export const dbBackend: FileBackend = {
  async put(file) {
    return file.base64;
  },
  async read(row) {
    return new Uint8Array(Buffer.from(row.data_base64, "base64"));
  },
  async remove() {},
};
