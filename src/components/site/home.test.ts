import { describe, expect, it } from "vitest";
import { houseBlank } from "@/lib/pod/house-blanks";

// The home page draws these three blanks in black. Its fallback colour only exists for
// the type checker; this proves it never draws.
describe("home page mockups", () => {
  it.each(["tee-heavy", "hoodie-pullover", "jogger-court"])("%s has a black", (id) => {
    const black = houseBlank(id)?.colors.find((color) => color.code === "black");
    expect(black?.hex).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
