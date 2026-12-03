import { beforeEach, describe, expect, it } from "vitest";
import { houseIdeas, logoCards, type IdeaPiece } from "./ideas.ts";
import { savePendingLook, takePendingLook } from "./pending-look.ts";

const tee: IdeaPiece = {
  id: "house-tee",
  name: "Heavyweight Tee",
  group: "tees",
  shape: "tee",
  house: true,
  colors: [{ name: "Black", hex: "#111111" }],
  spots: [{ placement: "front", title: "Front", extraCents: 0 }],
};

beforeEach(() => window.sessionStorage.clear());

describe("a look kept across sign-in", () => {
  it("comes back once, on its own piece", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    savePendingLook({ kind: "idea", card: card! });
    expect(takePendingLook("house-tee")).toEqual({ kind: "idea", card: card! });
    expect(takePendingLook("house-tee")).toBeNull();
  });

  it("keeps a logo with its picture", () => {
    const [card] = logoCards([tee], "#ff0000", true);
    const start = { kind: "logo" as const, card: card!, src: "data:image/png;base64,AA" };
    savePendingLook(start);
    expect(takePendingLook("house-tee")).toEqual(start);
  });

  it("is dropped for another piece, or when it isn't a look", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    savePendingLook({ kind: "idea", card: card! });
    expect(takePendingLook("house-hoodie")).toBeNull();
    expect(takePendingLook("house-tee")).toBeNull();
    window.sessionStorage.setItem("studio:pending-look", "{not json");
    expect(takePendingLook("house-tee")).toBeNull();
    window.sessionStorage.setItem(
      "studio:pending-look",
      JSON.stringify({
        kind: "logo",
        src: "https://evil.example/x.png",
        card: { piece: { id: "house-tee" }, color: { name: "Black" } },
      }),
    );
    expect(takePendingLook("house-tee")).toBeNull();
  });
});
