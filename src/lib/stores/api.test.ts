import { describe, expect, it } from "vitest";
import { KIT_SAVE_MAX_CHARS, kitSaveInput } from "./api.ts";

describe("what saveMyKit takes", () => {
  it("passes the look on and keeps only the kit fields that were sent", () => {
    const look = { ground: "bone" };
    expect(
      kitSaveInput({ look, kit: { tagline: "Hi", front: "corner", sparkle: true } as never }),
    ).toEqual({ look, kit: { tagline: "Hi", front: "corner" } });
    expect(kitSaveInput({ look })).toEqual({ look, kit: {} });
  });

  it("never throws on junk", () => {
    for (const junk of [null, undefined, "x", 4, [], { kit: "x" }, { kit: [1, 2] }]) {
      expect(kitSaveInput(junk as never)).toEqual({ look: undefined, kit: {} });
    }
  });

  it("refuses a save over about 260 KB with a plain error, and takes a 150 KB logo", () => {
    const logo = `data:image/png;base64,${"A".repeat(200_000)}`;
    expect(kitSaveInput({ look: { logo } }).look).toEqual({ logo });
    const huge = { look: { logo: "A".repeat(KIT_SAVE_MAX_CHARS) } };
    expect(() => kitSaveInput(huge)).toThrow(
      "That's too much to save at once. Try a smaller logo.",
    );
  });
});
