import { describe, expect, it, vi } from "vitest";
import { DEFAULT_LOOK } from "../stores/look.ts";
import { studioKitFor } from "./studio-kit.server.ts";

// A store whose kit can't be read for colours: the palette is missing, as a broken row might be.
vi.mock("../brand/store-kit.server.ts", () => ({
  readStoreKit: async () => ({
    name: "Moth & Rust",
    look: DEFAULT_LOOK,
    kit: { palette: null, garmentColors: [] },
    house: false,
    refused: false,
  }),
}));

describe("the studio kit when the colours can't be read", () => {
  it("still has the store's name, and no colours", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "Moth & Rust" });
    expect(logged).toHaveBeenCalledTimes(1);
  });
});
