import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accountMailReady,
  emailAndPasswordOptions,
  emailVerificationOptions,
} from "./account-mail.server.ts";

const MAIL = {
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Shop <shop@example.com>",
} as NodeJS.ProcessEnv;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("account mail", () => {
  it("switches on with a mail key and sender, and EMAIL_VERIFICATION=off keeps it off", () => {
    expect(accountMailReady({} as NodeJS.ProcessEnv)).toBe(false);
    expect(accountMailReady({ RESEND_API_KEY: "re_test" } as NodeJS.ProcessEnv)).toBe(false);
    expect(accountMailReady(MAIL)).toBe(true);
    expect(accountMailReady({ ...MAIL, EMAIL_VERIFICATION: "OFF" })).toBe(false);
  });

  it("without mail, accounts work as before: no confirmation, no reset that would send nothing", () => {
    expect(emailAndPasswordOptions(false)).toEqual({ enabled: true });
    expect(emailVerificationOptions(false)).toBeUndefined();
  });

  it("with mail, asks for a confirmed email and signs everyone out when the password changes", () => {
    expect(emailAndPasswordOptions(true)).toMatchObject({
      enabled: true,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
    });
    expect(emailVerificationOptions(true)).toMatchObject({
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
    });
  });

  it("sends the reset and confirm links through Resend, to the account's address", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Shop <shop@example.com>");
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
      }),
    );
    const user = { email: "dee@example.com", name: "Dee Royal" };
    await emailAndPasswordOptions(true).sendResetPassword?.({
      user,
      url: "https://shop.example/r/abc",
    });
    await emailVerificationOptions(true)?.sendVerificationEmail({
      user,
      url: "https://shop.example/v/xyz",
    });
    expect(bodies.map((body) => [body.to, body.subject])).toEqual([
      [["dee@example.com"], "Reset your password"],
      [["dee@example.com"], "Confirm your email"],
    ]);
    expect(String(bodies[0]?.text)).toContain("https://shop.example/r/abc");
    expect(String(bodies[1]?.html)).toContain("https://shop.example/v/xyz");
    expect(String(bodies[1]?.text)).toContain("Hey Dee,");
  });

  it("logs a link that did not send, since someone is waiting on it", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Shop <shop@example.com>");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 }),
      ),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await emailAndPasswordOptions(true).sendResetPassword?.({
      user: { email: "a@example.com" },
      url: "https://x",
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("domain not verified"));
  });
});
