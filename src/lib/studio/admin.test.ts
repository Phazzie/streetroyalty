import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { adminEmails, isStudioAdmin } from "./admin.ts";

describe("isStudioAdmin", () => {
  it("fails closed until an allow list names the caller", () => {
    assert.equal(isStudioAdmin("owner@shop.test", undefined), false);
    assert.equal(isStudioAdmin("owner@shop.test", ""), false);
    assert.equal(isStudioAdmin(null, "owner@shop.test"), false);
    assert.equal(isStudioAdmin("buyer@shop.test", "owner@shop.test"), false);
    assert.equal(isStudioAdmin("Owner@Shop.test", "owner@shop.test, other@shop.test"), true);
  });

  it("never matches a blank email against a list with blanks in it", () => {
    assert.equal(isStudioAdmin("", "owner@shop.test,,"), false);
    assert.equal(isStudioAdmin("  ", " , owner@shop.test"), false);
  });
});

describe("adminEmails", () => {
  it("splits on commas, trims, lower-cases and drops blanks", () => {
    assert.deepEqual(adminEmails(" Owner@Shop.test ,, other@shop.test , "), [
      "owner@shop.test",
      "other@shop.test",
    ]);
    assert.deepEqual(adminEmails(" , ,"), []);
    assert.deepEqual(adminEmails(""), []);
    assert.deepEqual(adminEmails(undefined), []);
  });
});
