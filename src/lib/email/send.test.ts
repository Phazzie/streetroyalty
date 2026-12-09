import { describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { mailConfig, sendEmail, smtpOptions, smtpProblem, type MailTransport } from "./send.server.ts";

const EMAIL = { to: "a@example.com", subject: "Hi", text: "Hi", html: "<p>Hi</p>" };
const ENV = { RESEND_API_KEY: "re_test", EMAIL_FROM: "Street Royalty <orders@example.com>" };

describe("sendEmail", () => {
  it("sends nothing until a key and a from address are set", async () => {
    expect(mailConfig({})).toBeNull();
    expect(mailConfig({ RESEND_API_KEY: "re_test" })).toBeNull();
    const fetchImpl = vi.fn();
    expect(await sendEmail(EMAIL, { env: {}, fetchImpl })).toEqual({ sent: false, reason: "not_configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts to Resend with the reply-to address", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: "e1" }));
    const result = await sendEmail({ ...EMAIL, replyTo: "help@example.com" }, { env: ENV, fetchImpl });
    expect(result).toEqual({ sent: true, id: "e1" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: ENV.EMAIL_FROM,
      to: ["a@example.com"],
      reply_to: "help@example.com",
    });
  });

  it("reports a refusal or a dropped connection instead of throwing", async () => {
    const refused = vi.fn(async () => Response.json({ message: "domain not verified" }, { status: 403 }));
    expect(await sendEmail(EMAIL, { env: ENV, fetchImpl: refused })).toEqual({
      sent: false,
      reason: "domain not verified",
    });
    const blank = vi.fn(async () => new Response("oops", { status: 500 }));
    expect(await sendEmail(EMAIL, { env: ENV, fetchImpl: blank })).toEqual({ sent: false, reason: "http_500" });
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await sendEmail(EMAIL, { env: ENV, fetchImpl: offline })).toEqual({ sent: false, reason: "offline" });
  });
});

describe("sending through a mail server (Google Workspace and the like)", () => {
  const SMTP = {
    EMAIL_FROM: "Chey Society <hello@example.com>",
    SMTP_HOST: "smtp.gmail.com",
    SMTP_USER: "hello@example.com",
    SMTP_PASS: "abcd efgh ijkl mnop",
  };

  it("uses the mail server when SMTP_HOST is set, even with a Resend key, and drops the spaces Google shows", () => {
    expect(mailConfig({ ...SMTP, RESEND_API_KEY: "re_test" })).toEqual({
      via: "smtp",
      from: SMTP.EMAIL_FROM,
      host: "smtp.gmail.com",
      port: 465,
      user: "hello@example.com",
      pass: "abcdefghijklmnop",
    });
  });

  it("sends nothing while a part is missing", () => {
    expect(mailConfig({ ...SMTP, SMTP_PASS: "" })).toBeNull();
    expect(mailConfig({ ...SMTP, SMTP_USER: " " })).toBeNull();
    expect(mailConfig({ ...SMTP, EMAIL_FROM: "" })).toBeNull();
    expect(mailConfig({ ...SMTP, SMTP_PORT: "nope" })).toBeNull();
    expect(mailConfig({ ...SMTP, SMTP_PORT: "70000" })).toBeNull();
    expect(mailConfig({ ...SMTP, SMTP_PORT: "0" })).toBeNull();
  });

  it("keeps another server's password exactly as typed, spaces and all", () => {
    const config = mailConfig({ ...SMTP, SMTP_HOST: "smtp.fastmail.com", SMTP_PASS: " pass with spaces " });
    expect(config).toMatchObject({ via: "smtp", pass: " pass with spaces " });
  });

  it("says out loud when SMTP was started but not finished, even with a Resend key", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const env = { ...SMTP, SMTP_PASS: "", RESEND_API_KEY: "re_test" };
    expect(smtpProblem(env)).toBe("SMTP_HOST is set but SMTP_PASS is not");
    expect(await sendEmail(EMAIL, { env })).toEqual({ sent: false, reason: "smtp_incomplete" });
    expect(said).toHaveBeenCalledWith("[email] mail is off: SMTP_HOST is set but SMTP_PASS is not");
    expect(smtpProblem({ ...SMTP, SMTP_PORT: "99999" })).toBe("SMTP_PORT is not a port number");
    expect(smtpProblem(SMTP)).toBe("");
    said.mockRestore();
  });

  it("speaks TLS from the start on 465 and insists on upgrading on 587", () => {
    const on465 = mailConfig(SMTP);
    const on587 = mailConfig({ ...SMTP, SMTP_PORT: "587" });
    if (on465?.via !== "smtp" || on587?.via !== "smtp") throw new Error("expected smtp");
    expect(smtpOptions(on465)).toMatchObject({ host: "smtp.gmail.com", port: 465, secure: true, requireTLS: false });
    expect(smtpOptions(on587)).toMatchObject({ port: 587, secure: false, requireTLS: true });
  });

  it("hands the whole message to the server, with the reply-to address", async () => {
    // nodemailer's own stream transport builds the real message without a network.
    const built: string[] = [];
    const transport = (): MailTransport => {
      const stream = nodemailer.createTransport({ streamTransport: true, buffer: true });
      return {
        async sendMail(message) {
          const info = await stream.sendMail(message);
          built.push(String(info.message));
          return { messageId: info.messageId };
        },
      };
    };
    const result = await sendEmail({ ...EMAIL, replyTo: "help@example.com" }, { env: SMTP, transport });
    expect(result).toMatchObject({ sent: true });
    expect(built[0]).toMatch(/^From: Chey Society <hello@example.com>/m);
    expect(built[0]).toMatch(/^To: a@example.com/m);
    expect(built[0]).toMatch(/^Reply-To: help@example.com/m);
    expect(built[0]).toMatch(/^Subject: Hi/m);
  });

  it("reports a server that turns the login away instead of throwing", async () => {
    const transport = (): MailTransport => ({
      async sendMail() {
        throw new Error("Invalid login: 535-5.7.8 Username and Password not accepted");
      },
    });
    expect(await sendEmail(EMAIL, { env: SMTP, transport })).toEqual({
      sent: false,
      reason: "Invalid login: 535-5.7.8 Username and Password not accepted",
    });
  });
});
