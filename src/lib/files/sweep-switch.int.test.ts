import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { putFile, removeFile } from "./store.server.ts";
import { sweepFiles } from "./sweep.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";

// removeFile stands in here as if its own switch were gone, so this pins the sweep's own check.
vi.mock("./store.server.ts", async (original) => ({
  ...(await original<typeof import("./store.server.ts")>()),
  removeFile: vi.fn(async () => "removed"),
}));

beforeEach(truncateAll);

describe("the sweep's own switch", () => {
  it("never asks to remove a file while SWEEP_REMOVES is off, even one ready to go", async () => {
    const id = await putFile("ada", { mime: "image/png", base64: pngDataUrl(4, 4).split(",")[1] ?? "" });
    const sql = await getSql();
    await sql`update print_files set created_at = now() - interval '5 days', sweep_marked_at = now() - interval '2 days' where id = ${id}`;
    const report = await sweepFiles({ limit: 500, deadline: Date.now() + 60_000 });
    expect(report.wouldRemove).toMatchObject({ count: 1, oldestId: id });
    expect(report.removed.count).toBe(0);
    expect(removeFile).not.toHaveBeenCalled();
  });
});
