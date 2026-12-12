import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { studioErrorText } from "./notes.ts";

const TOO_BIG =
  "That was too big to send in one go. Shrink the biggest picture (Clean it up can make it smaller), or take one off, then save again.";
const DROPPED = "The connection dropped before it got through. Check your signal and try again. Your design is still here.";
const TOO_LONG = "That took too long and stopped. Try again in a moment. Your design is still here.";
const NOT_THROUGH = "That didn't go through. Try again in a moment. Your design is still here.";
const SIGN_IN = "Sign in to keep this. Your design stays right here while you do.";

function named(name: string, message = "") {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe("what the studio says when something failed", () => {
  const cases: [string, unknown, string][] = [
    ["Vercel's too-big page", new Error("Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE\n\niad1::x"), TOO_BIG],
    ["a plain Payload Too Large", new Error("Payload Too Large"), TOO_BIG],
    ["Chrome's dropped connection", new TypeError("Failed to fetch"), DROPPED],
    ["Safari's dropped connection", new TypeError("Load failed"), DROPPED],
    ["Firefox's dropped connection", new TypeError("NetworkError when attempting to fetch resource."), DROPPED],
    ["an abort", named("AbortError", "The operation was aborted."), TOO_LONG],
    ["a timeout", named("TimeoutError", "signal timed out"), TOO_LONG],
    ["Vercel's timeout page", new Error("An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT"), TOO_LONG],
    ["a gateway timeout", new Error("Gateway Timeout"), TOO_LONG],
    ["an HTML error page", new Error("<!DOCTYPE html><html><body>502</body></html>"), NOT_THROUGH],
    ["a wall of text", new Error("x".repeat(241)), NOT_THROUGH],
    ["a thrown string", "oops", NOT_THROUGH],
    ["nothing at all", undefined, NOT_THROUGH],
    ["a missing content-type in production", new Error("Invariant failed: expected content-type header to be set"), NOT_THROUGH],
    ["a library's words", new Error("socket hang up"), NOT_THROUGH],
    ["an empty message", new Error(""), NOT_THROUGH],
    ["our own sentence", new Error("Name the piece."), "Name the piece."],
    ["our own question", new Error("Is that yours?"), "Is that yours?"],
    ["a sentence that only mentions a number", new Error("Keep it under 413 characters."), "Keep it under 413 characters."],
    ["a TypeError of our own", new TypeError("Pick a colour first."), "Pick a colour first."],
    ["sign-in", new Error("Unauthorized"), SIGN_IN],
    ["sign-in as a bare word", "Unauthorized", SIGN_IN],
  ];
  for (const [label, input, want] of cases) {
    it(label, () => assert.equal(studioErrorText(input), want));
  }

  it("never says it did not land", () => {
    for (const [, input] of cases) assert.doesNotMatch(studioErrorText(input), /did not land/);
  });
});
