import { notFound, redirect } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FALLBACK,
  PAYMENTS_BUSY,
  PRINTER_BUSY,
  PublicError,
  publicText,
  withPublicErrors,
} from "./errors.ts";
import { StripeError } from "./payments/stripe.ts";
import { PodError } from "./pod/types.ts";

afterEach(() => vi.restoreAllMocks());

function quietLog() {
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
}

describe("publicText", () => {
  it("shows a PublicError's own words and logs nothing", () => {
    const log = quietLog();
    expect(publicText(new PublicError("Add a city."), "x", "t")).toBe("Add a city.");
    expect(log).not.toHaveBeenCalled();
  });

  it("hides an internal message behind the fallback and logs it once, without the stack", () => {
    const log = quietLog();
    const text = publicText(
      new Error("STRIPE_SECRET_KEY is required when PAYMENTS_MODE=live."),
      "Fallback.",
      "t",
    );
    expect(text).toBe("Fallback.");
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[t]", {
      name: "Error",
      status: undefined,
      code: undefined,
      reason: "STRIPE_SECRET_KEY is required when PAYMENTS_MODE=live.",
    });
  });

  it.each([
    ["a parse failure", new SyntaxError("Unexpected token '<'")],
    ["a Printful 502", new PodError("Printful returned a non-JSON response (502)", 502)],
    ["a Printful timeout", new PodError("Printful did not answer in time", 504)],
    ["a Stripe timeout", new StripeError("Stripe did not answer in time", 504)],
    [
      "the platform's timeout",
      Object.assign(new Error("The operation was aborted due to timeout"), {
        name: "TimeoutError",
      }),
    ],
    [
      "a Postgres unique violation",
      Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" }),
    ],
    ["a thrown string", "boom"],
  ])("gives the fallback for %s", (_what, error) => {
    const log = quietLog();
    expect(publicText(error, "Fallback.", "t")).toBe("Fallback.");
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("logs only the start of Printful's message, never the address it repeats", () => {
    const log = quietLog();
    publicText(
      new PodError("Invalid recipient: 12 Secret Lane, Springfield, ada@example.com", 400),
      "F.",
      "t",
    );
    expect(log).toHaveBeenCalledWith("[t]", {
      name: "PodError",
      status: 400,
      code: undefined,
      reason: "Invalid recipient",
    });
  });

  it("never hands on an outside status: a 200 or a 404 reads as the shop's own failure", async () => {
    quietLog();
    for (const status of [200, 404]) {
      await expect(
        withPublicErrors("t", "F.", async () =>
          Promise.reject(new StripeError("Stripe returned a non-JSON response", status)),
        ),
      ).rejects.toMatchObject({ message: "F.", status: 503 });
    }
    await expect(
      withPublicErrors("t", "F.", async () =>
        Promise.reject(Object.assign(new Error("x"), { status: 404 })),
      ),
    ).rejects.toMatchObject({
      status: 500,
    });
  });

  it("says the printer or payments are busy on a 429", () => {
    quietLog();
    expect(publicText(new PodError("Too Many Requests", 429), "Fallback.", "t")).toBe(PRINTER_BUSY);
    expect(publicText(new StripeError("Rate limited", 429), "Fallback.", "t")).toBe(PAYMENTS_BUSY);
  });
});

describe("withPublicErrors", () => {
  it("passes a result straight through", async () => {
    expect(await withPublicErrors("t", "Fallback.", async () => 7)).toBe(7);
  });

  it("turns an internal failure into a PublicError carrying the fallback", async () => {
    quietLog();
    const thrown = await withPublicErrors("t", FALLBACK.checkout, async () => {
      throw new PodError("Printful request failed: socket hang up", 502);
    }).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(PublicError);
    expect(thrown).toMatchObject({ message: FALLBACK.checkout, status: 503 });
  });

  it("keeps a PublicError as it is", async () => {
    const error = new PublicError("Pick a size in this color.");
    await expect(
      withPublicErrors("t", "Fallback.", async () => Promise.reject(error)),
    ).rejects.toBe(error);
  });

  it("rethrows sign-in, cross-site and router errors untouched", async () => {
    // The shape auth middleware throws (verify.server.ts UnauthorizedError).
    const unauthorized = Object.assign(new Error("Unauthorized"), {
      name: "UnauthorizedError",
      status: 401,
    });
    await expect(
      withPublicErrors("t", "Fallback.", async () => Promise.reject(unauthorized)),
    ).rejects.toBe(unauthorized);
    const crossSite = Object.assign(new Error("Forbidden: cross-site request blocked"), {
      name: "CrossSiteRequestError",
    });
    await expect(
      withPublicErrors("t", "Fallback.", async () => Promise.reject(crossSite)),
    ).rejects.toBe(crossSite);
    const moved = redirect({ to: "/" });
    await expect(
      withPublicErrors("t", "Fallback.", async () => Promise.reject(moved)),
    ).rejects.toBe(moved);
    const missing = notFound();
    await expect(
      withPublicErrors("t", "Fallback.", async () => Promise.reject(missing)),
    ).rejects.toBe(missing);
  });

  it("never treats Printful or Stripe turning the shop's key away as the shopper's sign-in", async () => {
    quietLog();
    await expect(
      withPublicErrors("t", "Fallback.", async () =>
        Promise.reject(new PodError("Invalid token", 401)),
      ),
    ).rejects.toMatchObject({ name: "PublicError", message: "Fallback.", status: 503 });
    await expect(
      withPublicErrors("t", "Fallback.", async () =>
        Promise.reject(new StripeError("Invalid API Key", 401)),
      ),
    ).rejects.toMatchObject({ name: "PublicError", message: "Fallback.", status: 503 });
  });

  it("uses a function's own sentence for an error it understands", async () => {
    quietLog();
    const map = (error: unknown) =>
      error instanceof PodError && error.status === 400 ? "Check the address." : null;
    await expect(
      withPublicErrors(
        "t",
        "Fallback.",
        async () => Promise.reject(new PodError("Invalid zip", 400)),
        map,
      ),
    ).rejects.toMatchObject({ message: "Check the address." });
    await expect(
      withPublicErrors(
        "t",
        "Fallback.",
        async () => Promise.reject(new PodError("down", 503)),
        map,
      ),
    ).rejects.toMatchObject({ message: "Fallback." });
  });
});
