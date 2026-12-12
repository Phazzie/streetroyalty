import { describe, expect, it } from "vitest";
import { deliveryLine, orderDate, shipToFrom, shippingWord, statusWords } from "./order-words.ts";

const words = (status: string, paymentStatus = "paid", onHold = false) =>
  statusWords({ status, paymentStatus, onHold });

describe("statusWords", () => {
  it.each([
    ["draft", "unpaid", "Waiting for payment"],
    ["awaiting_payment", "unpaid", "Waiting for payment"],
    ["paid", "paid", "Paid. Going to the printer"],
    ["submitted", "paid", "At the printer"],
    ["shipped", "paid", "Shipped"],
    ["delivered", "paid", "Delivered"],
    ["failed", "paid", "On hold"],
    ["needs_review", "paid", "On hold"],
    ["canceled", "unpaid", "Canceled. Nothing was charged"],
    ["canceled", "paid", "Canceled"],
    ["canceled", "refunded", "Canceled"],
  ])("%s (%s) reads %s", (status, payment, expected) => {
    expect(words(status, payment)).toBe(expected);
  });

  it("says On hold while the printer is holding it", () => {
    expect(words("submitted", "paid", true)).toBe("On hold");
  });

  it("says an unknown word with spaces", () => {
    expect(words("lost_in_post")).toBe("lost in post");
  });
});

describe("deliveryLine", () => {
  it("gives a range, one figure, or nothing", () => {
    expect(deliveryLine({ minDays: 5, maxDays: 8 })).toBe("Arrives 5-8 days after it's printed");
    expect(deliveryLine({ minDays: 3, maxDays: 3 })).toBe("Arrives about 3 days after it's printed");
    expect(deliveryLine({ minDays: null, maxDays: 4 })).toBe("Arrives about 4 days after it's printed");
    expect(deliveryLine({ minDays: null, maxDays: null })).toBeNull();
  });
});

describe("the order card's small words", () => {
  it("reads Postgres's timestamp text as a date", () => {
    expect(orderDate("2026-12-12 15:04:05.123456+00")).toBe("Dec 12, 2026");
    expect(orderDate("2026-12-12T15:04:05.000Z")).toBe("Dec 12, 2026");
    expect(orderDate("not a date")).toBe("");
  });

  it("names the shipping method in words", () => {
    expect(shippingWord("STANDARD")).toBe("Standard");
    expect(shippingWord("EXPRESS")).toBe("Express");
    expect(shippingWord("PRINTFUL_FAST")).toBe("Fast");
    expect(shippingWord("")).toBe("");
  });

  it("builds the ship-to line from the stored address, never phone or email", () => {
    const stored = JSON.stringify({
      name: "Ada Royal",
      address1: "1 Crown St",
      city: "Brooklyn",
      stateCode: "NY",
      zip: "11201",
      countryCode: "US",
      phone: "555-0100",
      email: "ada@example.com",
    });
    expect(shipToFrom(stored)).toEqual({ name: "Ada Royal", line: "1 Crown St, Brooklyn, NY 11201, US" });
    expect(shipToFrom(JSON.stringify({ name: "Bo", address1: "2 High St", city: "London", zip: "N1 9GU", countryCode: "GB" }))).toEqual({
      name: "Bo",
      line: "2 High St, London, N1 9GU, GB",
    });
    expect(shipToFrom(JSON.stringify({ name: "Cy", address1: "9 Low Rd", address2: "Apt 4", city: "Austin", stateCode: "TX", zip: "78701", countryCode: "US" }))).toEqual({
      name: "Cy",
      line: "9 Low Rd, Apt 4, Austin, TX 78701, US",
    });
  });

  it("gives null for a broken or empty address", () => {
    expect(shipToFrom("{not json")).toBeNull();
    expect(shipToFrom("{}")).toBeNull();
    expect(shipToFrom("null")).toBeNull();
    expect(shipToFrom(null)).toBeNull();
  });
});
