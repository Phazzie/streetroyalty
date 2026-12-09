import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { truncateAll } from "../../test/db.ts";
import { setRequest } from "../../test/request.ts";
import type { Email } from "../email/send.server.ts";

/**
 * The real Better Auth stack with mail switched on, as it will be once RESEND_API_KEY and
 * EMAIL_FROM are set. Mail is caught instead of sent, so the links in it can be followed.
 */

const ORIGIN = "http://localhost:8080";
const PASSWORD = "correct horse battery";
const outbox: Email[] = [];

vi.mock("../email/send.server.ts", async (original) => ({
  ...(await original<typeof import("../email/send.server.ts")>()),
  sendEmail: async (email: Email) => {
    outbox.push(email);
    return { sent: true as const, id: `m${outbox.length}` };
  },
}));

async function freshAuth() {
  vi.resetModules();
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Shop <shop@example.com>");
  // The kill switch is off here whatever the shell running the tests says.
  vi.stubEnv("EMAIL_VERIFICATION", "");
  return (await import("./server.ts")).auth;
}

function linkIn(email: Email | undefined): string {
  return /https?:\/\/\S+/.exec(email?.text ?? "")?.[0] ?? "";
}

beforeEach(async () => {
  outbox.length = 0;
  await truncateAll();
  setRequest({ url: `${ORIGIN}/` });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("accounts once mail is on", () => {
  it("asks a new password account to confirm its email before it is signed in", async () => {
    const auth = await freshAuth();
    const headers = new Headers({ origin: ORIGIN });
    const signedUp = await auth.api.signUpEmail({
      body: { email: "dee@example.com", password: PASSWORD, name: "Dee", callbackURL: "/studio" },
      headers,
    });
    expect(signedUp.token).toBeNull();
    expect(outbox.map((mail) => [mail.to, mail.subject])).toEqual([
      ["dee@example.com", "Confirm your email"],
    ]);

    // Signing in first is refused, and sends a fresh link.
    await expect(
      auth.api.signInEmail({ body: { email: "dee@example.com", password: PASSWORD }, headers }),
    ).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    expect(outbox).toHaveLength(2);

    // Tapping the link signs them in: the answer carries a session cookie that works.
    const confirmed = await auth.handler(new Request(linkIn(outbox[1]), { headers }));
    expect(confirmed.status).toBe(302);
    const cookie = confirmed.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    expect(cookie).toContain("session_token=");
    const session = await auth.api.getSession({
      headers: new Headers({ origin: ORIGIN, cookie }),
    });
    expect(session?.user.email).toBe("dee@example.com");
    expect(session?.user.emailVerified).toBe(true);

    const signedIn = await auth.api.signInEmail({
      body: { email: "dee@example.com", password: PASSWORD },
      headers,
    });
    expect(signedIn.token).toBeTruthy();
  });

  it("resets a forgotten password by emailed link, and the old one stops working", async () => {
    const auth = await freshAuth();
    const headers = new Headers({ origin: ORIGIN });
    await auth.api.signUpEmail({
      body: { email: "dee@example.com", password: PASSWORD, name: "Dee" },
      headers,
    });
    await auth.handler(new Request(linkIn(outbox[0]), { headers }));
    outbox.length = 0;

    const known = await auth.api.requestPasswordReset({
      body: { email: "dee@example.com", redirectTo: "/reset-password" },
      headers,
    });
    // Nobody learns whether an address has an account: an unknown one gets the same answer and no mail.
    const unknown = await auth.api.requestPasswordReset({
      body: { email: "nobody@example.com", redirectTo: "/reset-password" },
      headers,
    });
    expect(unknown).toEqual(known);
    expect(outbox.map((mail) => [mail.to, mail.subject])).toEqual([
      ["dee@example.com", "Reset your password"],
    ]);

    const landing = await auth.handler(new Request(linkIn(outbox[0]), { headers }));
    const location = new URL(landing.headers.get("location") ?? "", ORIGIN);
    expect(location.pathname).toBe("/reset-password");
    const token = location.searchParams.get("token") ?? "";
    expect(token).toBeTruthy();

    await auth.api.resetPassword({ body: { newPassword: "a brand new phrase", token }, headers });
    await expect(
      auth.api.signInEmail({ body: { email: "dee@example.com", password: PASSWORD }, headers }),
    ).rejects.toMatchObject({ body: { code: "INVALID_EMAIL_OR_PASSWORD" } });
    const back = await auth.api.signInEmail({
      body: { email: "dee@example.com", password: "a brand new phrase" },
      headers,
    });
    expect(back.token).toBeTruthy();
    // The token is single use.
    await expect(
      auth.api.resetPassword({ body: { newPassword: "another phrase here", token }, headers }),
    ).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });
  });
});
