import { env } from "../config/env.js";

export type Mail = { to: string; subject: string; text: string; html: string };

export interface MailTransport {
  send(mail: Mail): Promise<void>;
}

// ---------------------------------------------------------------- providers

/** Development only: prints the message (including the code) to the API log. */
const consoleTransport: MailTransport = {
  async send(mail) {
    if (env.NODE_ENV !== "development") return;
    console.info(`[dev-mail] to=${mail.to} subject="${mail.subject}"\n${mail.text}\n`);
  },
};

function smtpTransport(): MailTransport {
  let transporter: Promise<{ sendMail(message: Record<string, unknown>): Promise<unknown> }> | null = null;
  return {
    async send(mail) {
      transporter ??= import("nodemailer").then((nodemailer) =>
        nodemailer.createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          // true = implicit TLS (port 465). false = STARTTLS is used when the server offers it.
          secure: env.SMTP_SECURE,
          auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? "" } : undefined,
          connectionTimeout: 10_000,
          socketTimeout: 15_000,
        }),
      );
      await (await transporter).sendMail({
        from: env.EMAIL_FROM,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
    },
  };
}

const resendTransport: MailTransport = {
  async send(mail) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    // The response body is not logged: it can echo the message.
    if (!res.ok) throw new Error(`Resend rejected the message (HTTP ${res.status})`);
  },
};

function createTransport(): MailTransport {
  switch (env.EMAIL_PROVIDER) {
    case "smtp":
      return smtpTransport();
    case "resend":
      return resendTransport;
    default:
      return consoleTransport;
  }
}

// ---------------------------------------------------------------------- api

let transport: MailTransport | null = null;

/** Tests inject a transport that records messages. Pass null to restore the configured one. */
export function setMailTransport(next: MailTransport | null) {
  transport = next;
}

export async function sendMail(mail: Mail): Promise<void> {
  transport ??= createTransport();
  await transport.send(mail);
}

/**
 * Fire and forget. Responses never wait for the mail provider, so "this address has an
 * account" cannot be guessed from how long a request takes. Failures are logged without the
 * message body: it contains the code.
 */
export function sendMailInBackground(mail: Mail): Promise<void> {
  return sendMail(mail).catch((err: unknown) => {
    console.error(`Email delivery failed (${env.EMAIL_PROVIDER}):`, err instanceof Error ? err.message : "unknown error");
  });
}
