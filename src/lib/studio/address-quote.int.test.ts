import { beforeEach, describe, expect, it, vi } from "vitest";
import { truncateAll } from "../../test/db.ts";
import { RECIPIENT, seedCart } from "../../test/seed.ts";

/**
 * The address rules run on the server, through the same server function checkout calls, and
 * their sentence reaches the buyer word for word. A wrapper that swapped it for a generic
 * "something went wrong" would fail here.
 */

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
        (fn: (args: { data: unknown; context: { userId: string } }) => unknown) =>
        (call: Call) =>
          fn({ data: check(call.data), context: { userId: call.userId } }),
    };
    return builder;
  },
}));
vi.mock("../auth/middleware.ts", () => ({ authMiddleware: {} }));

const { shippingQuote } = (await import("./api.ts")) as unknown as {
  shippingQuote: (call: Call) => Promise<{ rates: { id: string }[] }>;
};

beforeEach(truncateAll);

describe("quoting shipping for an address", () => {
  it("says what is wrong with a US ZIP", async () => {
    await seedCart("ada");
    await expect(
      shippingQuote({ userId: "ada", data: { recipient: { ...RECIPIENT, zip: "1120" } } }),
    ).rejects.toThrow("A US ZIP is 5 digits, like 11201.");
  });

  it("says what is wrong with a US state", async () => {
    await seedCart("ada");
    await expect(
      shippingQuote({ userId: "ada", data: { recipient: { ...RECIPIENT, stateCode: "ZZ" } } }),
    ).rejects.toThrow("That's not a US state code. Use two letters, like NY.");
  });

  it("quotes a good address", async () => {
    await seedCart("ada");
    const quote = await shippingQuote({ userId: "ada", data: { recipient: RECIPIENT } });
    expect(quote.rates.length).toBeGreaterThan(0);
  });
});
