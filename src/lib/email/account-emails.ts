import { PLATFORM } from "../brand/platform.ts";
import { emailPage, escapeHtml, type Rendered } from "./order-emails.ts";

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}

/** The link that proves an email address belongs to the person who signed up with it. */
export function verifyEmail(input: { name: string; url: string }): Rendered {
  const hello = `Hey ${firstName(input.name)},`;
  const line = "Tap the button to confirm this is your email. Then you're in.";
  const note = "If you didn't make an account, ignore this. Nothing happens until someone taps it.";
  return {
    subject: "Confirm your email",
    text: [hello, "", line, "", input.url, "", note, "", PLATFORM.name].join("\n"),
    html: emailPage({
      heading: "Confirm it's you.",
      body: [escapeHtml(hello), escapeHtml(line), escapeHtml(note)],
      button: { label: "Confirm my email", href: input.url },
    }),
  };
}

/** The link that lets someone choose a new password. */
export function resetPasswordEmail(input: { name: string; url: string }): Rendered {
  const hello = `Hey ${firstName(input.name)},`;
  const line =
    "Someone asked to reset the password on this account. Tap the button to pick a new one. The link works for one hour.";
  const note = "If that wasn't you, ignore this. Your password stays the same.";
  return {
    subject: "Reset your password",
    text: [hello, "", line, "", input.url, "", note, "", PLATFORM.name].join("\n"),
    html: emailPage({
      heading: "New password.",
      body: [escapeHtml(hello), escapeHtml(line), escapeHtml(note)],
      button: { label: "Pick a new password", href: input.url },
    }),
  };
}
