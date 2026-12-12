import { describe, expect, it, vi } from "vitest";

// TanStack's server-function builder, stood in for: the signed-in user arrives in `context`
// the way authMiddleware puts it there, and whatever the browser sent arrives as `data`.
type Call = { data?: unknown; userId: string };
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let check = (input: unknown) => input;
    const builder = {
      middleware: () => builder,
      validator: (fn: typeof check) => {
        check = fn;
        return builder;
      },
      handler:
        (fn: (args: { data: unknown; context: { userId: string } }) => unknown) => (call: Call) =>
          fn({ data: check(call.data), context: { userId: call.userId } }),
    };
    return builder;
  },
}));
vi.mock("../auth/middleware.ts", () => ({ authMiddleware: {} }));
const saveKit = vi.hoisted(() => vi.fn(async () => "saved"));
vi.mock("./my-store.server.ts", () => ({ saveKit }));

const { KIT_SAVE_MAX_CHARS, kitSaveInput, saveMyKit } = await import("./api.ts");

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

describe("whose brand saveMyKit saves", () => {
  it("is always the signed-in owner's, whatever owner the browser names", async () => {
    const look = { ground: "bone" };
    const forged = { look, kit: { tagline: "Mine now." }, ownerId: "bo", userId: "bo" };
    const call = saveMyKit as unknown as (call: Call) => Promise<unknown>;

    await expect(call({ data: forged, userId: "ada" })).resolves.toBe("saved");

    expect(saveKit).toHaveBeenCalledTimes(1);
    expect(saveKit).toHaveBeenCalledWith("ada", { look, kit: { tagline: "Mine now." } });
  });
});
