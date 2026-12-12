import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOOK } from "../stores/look.ts";
import { studioKitFor } from "./studio-kit.server.ts";

const store = vi.hoisted(() => ({ read: null as null | (() => Promise<unknown>) }));

vi.mock("../brand/store-kit.server.ts", () => ({ readStoreKit: () => store.read?.() }));

afterEach(() => {
  store.read = null;
  vi.restoreAllMocks();
});

describe("the studio kit when the store's kit goes wrong", () => {
  it("keeps the store's name and drops the colours when they can't be made", async () => {
    // A palette missing, as a broken row might hold: the colours throw, the name stands.
    store.read = async () => ({
      name: "Moth & Rust",
      look: DEFAULT_LOOK,
      kit: { palette: null, garmentColors: [] },
      house: false,
      refused: false,
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "Moth & Rust" });
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("is no kit when the store can't be read at all", async () => {
    // The name and the colours come from the same read, so a failed read has neither: no kit,
    // as before colours, when brandForMaker's read failing gave no kit too.
    store.read = () => Promise.reject(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "" });
  });
});
