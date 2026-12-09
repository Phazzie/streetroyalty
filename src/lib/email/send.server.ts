import nodemailer from "nodemailer";

/**
 * Sends one email, through any mail server that speaks SMTP (Google Workspace, Outlook,
 * Zoho, Fastmail, Resend's SMTP and so on) or through Resend's HTTP API.
 *
 * - SMTP: SMTP_HOST, SMTP_USER, SMTP_PASS and EMAIL_FROM; SMTP_PORT is 465 when left out.
 *   For Google Workspace that is smtp.gmail.com, the Workspace address, and an app
 *   password made in that Google account's security settings.
 * - Resend: RESEND_API_KEY and EMAIL_FROM (an address on a domain verified in Resend).
 *
 * SMTP is used when SMTP_HOST is set. Without either, nothing is sent and the caller is
 * told so. It never throws: an email is never worth failing an order.
 */
export type Email = { to: string; subject: string; text: string; html: string; replyTo?: string };

export type SendResult = { sent: true; id: string } | { sent: false; reason: string };

export type MailConfig =
  | { via: "smtp"; from: string; host: string; port: number; user: string; pass: string }
  | { via: "resend"; from: string; apiKey: string };

/** The smallest part of a nodemailer transport this file uses, so tests can stand in for it. */
export type MailTransport = {
  sendMail(message: Record<string, unknown>): Promise<{ messageId?: string }>;
};

/** Google's own mail servers, whose app passwords are shown in groups of four with spaces. */
const GOOGLE_SMTP = new Set(["smtp.gmail.com", "smtp-relay.gmail.com"]);

/**
 * What is wrong with an SMTP setup that was started (SMTP_HOST is set) but not finished, or
 * "" when there is nothing wrong. SMTP_HOST chooses SMTP, so a half-done setup sends nothing
 * at all, even with a Resend key; this says why.
 */
export function smtpProblem(env: NodeJS.ProcessEnv = process.env): string {
  if (!env.SMTP_HOST?.trim()) return "";
  const missing = ["EMAIL_FROM", "SMTP_USER", "SMTP_PASS"].filter((name) => !env[name]?.trim());
  if (missing.length > 0) return `SMTP_HOST is set but ${missing.join(", ")} is not`;
  const port = Number(env.SMTP_PORT?.trim() || "465");
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "SMTP_PORT is not a port number";
  return "";
}

export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig | null {
  const from = env.EMAIL_FROM?.trim() ?? "";
  if (!from) return null;
  const host = env.SMTP_HOST?.trim() ?? "";
  if (host) {
    if (smtpProblem(env)) return null;
    const user = env.SMTP_USER?.trim() ?? "";
    const raw = env.SMTP_PASS ?? "";
    // Only Google's spaces are decoration; any other server's password is used exactly as typed.
    const pass = GOOGLE_SMTP.has(host.toLowerCase()) ? raw.replace(/\s+/g, "") : raw;
    const port = Number(env.SMTP_PORT?.trim() || "465");
    return { via: "smtp", from, host, port, user, pass };
  }
  const apiKey = env.RESEND_API_KEY?.trim() ?? "";
  return apiKey ? { via: "resend", from, apiKey } : null;
}

/** How to reach the mail server. Exported for the tests. */
export function smtpOptions(config: Extract<MailConfig, { via: "smtp" }>) {
  return {
    host: config.host,
    port: config.port,
    // 465 speaks TLS from the first byte; 587 and 25 start plain and must upgrade.
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 8000,
  };
}

function smtpTransport(config: Extract<MailConfig, { via: "smtp" }>): MailTransport {
  return nodemailer.createTransport(smtpOptions(config));
}

export async function sendEmail(
  email: Email,
  options: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    transport?: (config: Extract<MailConfig, { via: "smtp" }>) => MailTransport;
  } = {},
): Promise<SendResult> {
  const config = mailConfig(options.env);
  if (!config) {
    const problem = smtpProblem(options.env);
    if (problem) {
      console.error(`[email] mail is off: ${problem}`);
      return { sent: false, reason: "smtp_incomplete" };
    }
    return { sent: false, reason: "not_configured" };
  }
  try {
    if (config.via === "smtp") {
      const info = await (options.transport ?? smtpTransport)(config).sendMail({
        from: config.from,
        to: email.to,
        subject: email.subject,
        text: email.text,
        html: email.html,
        ...(email.replyTo ? { replyTo: email.replyTo } : {}),
      });
      return { sent: true, id: String(info.messageId ?? "") };
    }
    const response = await (options.fetchImpl ?? fetch)("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: config.from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        ...(email.replyTo ? { reply_to: email.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await response.json().catch(() => ({}))) as { id?: unknown; message?: unknown };
    if (!response.ok) return { sent: false, reason: String(body.message ?? `http_${response.status}`) };
    return { sent: true, id: String(body.id ?? "") };
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.message : "send_failed" };
  }
}
