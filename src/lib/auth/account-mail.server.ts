import { resetPasswordEmail, verifyEmail } from "../email/account-emails.ts";
import { mailConfig, sendEmail } from "../email/send.server.ts";

type MailUser = { email: string; name?: string | null };

/**
 * Whether sign-up confirms emails and "Forgot password?" works. Both need mail, so both
 * switch on by themselves once mail is set up (EMAIL_FROM with SMTP_HOST or RESEND_API_KEY). EMAIL_VERIFICATION=off
 * keeps them off even then. Read once, when the server starts.
 */
export function accountMailReady(env: NodeJS.ProcessEnv = process.env): boolean {
  if (
    String(env.EMAIL_VERIFICATION ?? "")
      .trim()
      .toLowerCase() === "off"
  )
    return false;
  return mailConfig(env) !== null;
}

async function deliver(
  kind: string,
  to: string,
  rendered: { subject: string; text: string; html: string },
) {
  const result = await sendEmail({ to, ...rendered });
  // A person is waiting on this one, so a failure is loud in the logs.
  if (!result.sent) console.error(`[email] ${kind} email did not send: ${result.reason}`);
}

/**
 * The Better Auth settings for email and password. Without mail, accounts work as they
 * always have: no confirmation step, and no reset (it would send nothing).
 */
export function emailAndPasswordOptions(ready = accountMailReady()) {
  if (!ready) return { enabled: true };
  return {
    enabled: true,
    requireEmailVerification: true,
    // Whoever had the old password is signed out everywhere once it changes.
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 60 * 60,
    sendResetPassword: async ({ user, url }: { user: MailUser; url: string }) => {
      await deliver(
        "reset-password",
        user.email,
        resetPasswordEmail({ name: user.name ?? "", url }),
      );
    },
  };
}

export function emailVerificationOptions(ready = accountMailReady()) {
  if (!ready) return undefined;
  return {
    sendOnSignUp: true,
    // Signing in before confirming sends a fresh link, so a lost email is never a dead end.
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async ({ user, url }: { user: MailUser; url: string }) => {
      await deliver("verify-email", user.email, verifyEmail({ name: user.name ?? "", url }));
    },
  };
}
