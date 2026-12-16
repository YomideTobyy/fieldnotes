import type { EmailSettings } from '@fieldnotes/shared';
import nodemailer from 'nodemailer';

/** Sends one plain-text email. Tests pass a fake that records what would be sent. */
export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

/**
 * What went wrong, without the mail server's own words: those often repeat the
 * recipient's address ("550 <name@example.com> unknown"), and this ends up in
 * the log and in Redis. The codes are enough to find the problem.
 */
export function describeMailError(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const parts = [typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : null, typeof responseCode === 'number' ? `SMTP ${responseCode}` : null];
  const known = parts.filter((part) => part !== null).join(', ');
  return `The email could not be sent (${known || 'unknown reason'}). Check the SMTP_ settings and the mail service.`;
}

/**
 * The real mailer, over SMTP (nodemailer). Port 465 uses TLS from the start;
 * any other port must upgrade to TLS (STARTTLS) in production, so passwords
 * and reset links never travel unencrypted.
 */
export function smtpMailer(settings: EmailSettings, production: boolean): Mailer {
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    requireTLS: production && settings.port !== 465,
    auth: { user: settings.user, pass: settings.password },
    // A stuck mail server must not hold a job forever.
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
  });
  return {
    async send({ to, subject, text }) {
      await transport.sendMail({ from: settings.from, to, subject, text }).catch((error: unknown) => {
        throw new Error(describeMailError(error));
      });
    },
  };
}
