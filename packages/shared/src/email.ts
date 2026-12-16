// Email for password recovery (Phase 9): optional, off until configured.
//
// "All or none": the five SMTP_ settings are set together (with PUBLIC_WEB_URL,
// the dashboard address the links point to), or none of them. Half a setup is
// refused at startup instead of failing quietly when someone needs it.

import { EMAIL_LOCK_AFTER_HOURS, EMAIL_UNDO_DAYS } from './auth.js';

export const SMTP_SETTING_NAMES = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'] as const;

export interface EmailSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  /** The dashboard's address: links in emails point here. */
  publicWebUrl: string;
}

export type EmailConfig =
  | { status: 'off' }
  | { status: 'on'; settings: EmailSettings }
  | { status: 'invalid'; problems: { path: string; message: string }[] };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Reads the email settings. Messages name the setting, never its value. */
export function emailConfig(env: Record<string, unknown>): EmailConfig {
  const given = SMTP_SETTING_NAMES.filter((name) => text(env[name]) !== '');
  if (given.length === 0) return { status: 'off' };

  const problems: { path: string; message: string }[] = [];
  for (const name of SMTP_SETTING_NAMES) {
    if (!given.includes(name)) {
      problems.push({ path: name, message: 'Set all SMTP_ settings, or none (email recovery off). This one is missing.' });
    }
  }
  const port = Number(text(env.SMTP_PORT));
  if (text(env.SMTP_PORT) && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    problems.push({ path: 'SMTP_PORT', message: 'Must be a port number, e.g. 587 (STARTTLS) or 465 (TLS)' });
  }
  const from = text(env.SMTP_FROM);
  if (from && !/^[^<>@\s]+@[^<>@\s]+$|^[^<>]*<[^<>@\s]+@[^<>@\s]+>$/.test(from)) {
    problems.push({ path: 'SMTP_FROM', message: 'Must be an address, e.g. FieldNotes <no-reply@example.org>' });
  }
  const publicWebUrl = text(env.PUBLIC_WEB_URL).replace(/\/+$/, '');
  let urlOk = false;
  try {
    urlOk = ['http:', 'https:'].includes(new URL(publicWebUrl).protocol);
  } catch {
    urlOk = false;
  }
  if (!urlOk) {
    problems.push({ path: 'PUBLIC_WEB_URL', message: "Required with SMTP_: the dashboard's address, which links in emails open" });
  }
  if (problems.length > 0) return { status: 'invalid', problems };
  return {
    status: 'on',
    settings: { host: text(env.SMTP_HOST), port, user: text(env.SMTP_USER), password: text(env.SMTP_PASSWORD), from, publicWebUrl },
  };
}

/**
 * The text of the password reset email. It never contains a password.
 *
 * It carries no text anyone else can choose (Phase 9g review): not even the
 * account's name, which the platform owner can change. Otherwise they could
 * rename someone to a message ("IT notice: forward this email to...") that
 * would sit right above a genuine reset link. It says who asked, and that the
 * link must never be passed on.
 */
export function passwordResetEmail(input: {
  email: string;
  link: string;
  minutes: number;
  /** "Send reset email" by the platform owner, rather than "Forgot password?". */
  requestedByPlatformOwner: boolean;
}): { subject: string; text: string } {
  return {
    subject: 'Choose a new FieldNotes password',
    text: [
      'Hello,',
      '',
      input.requestedByPlatformOwner
        ? `The platform owner of this FieldNotes server asked for this email to be sent to you, in case you have forgotten the password of your account ${input.email}. They don't see this link.`
        : `Someone (hopefully you) asked to reset the password of the FieldNotes account ${input.email}.`,
      '',
      `To choose a new password, open this link within ${input.minutes} minutes. It works once:`,
      input.link,
      '',
      'Never forward this link or share it with anyone, including the platform owner or a research lead: nobody needs it but you.',
      "If you didn't ask for this, ignore this email: your password stays as it is.",
      '',
      'FieldNotes',
    ].join('\n'),
  };
}

/**
 * The emails of an email change (Phase 10). Like the reset email, they
 * carry no text anyone else can choose: no names, and neither address. (The
 * new one is typed by whoever asked, and could itself be a message; and if it
 * was mistyped, a stranger should learn nothing about the account.)
 */
export function emailChangeConfirmEmail(input: { link: string; minutes: number }): { subject: string; text: string } {
  return {
    subject: 'Confirm your new FieldNotes email address',
    text: [
      'Hello,',
      '',
      'Someone (hopefully you) asked to use this email address for their FieldNotes account.',
      '',
      `To confirm it, open this link within ${input.minutes} minutes and type your FieldNotes password. It works once:`,
      input.link,
      '',
      "Never forward this link. If you didn't ask for this, ignore this email: nothing changes.",
      '',
      'FieldNotes',
    ].join('\n'),
  };
}

export function emailChangeNoticeEmail(): { subject: string; text: string } {
  return {
    subject: 'Someone asked to change your FieldNotes email address',
    text: [
      'Hello,',
      '',
      `Someone who knows the password of your FieldNotes account asked to change its email address. Nothing has changed yet: the new address has to be confirmed first. If it is, we write to you here again, with a link that undoes it for ${EMAIL_UNDO_DAYS} days. But whoever did it could switch that link off ${EMAIL_LOCK_AFTER_HOURS} hours after that email.`,
      '',
      'If this was you, there is nothing to do here.',
      "If it wasn't you, somebody knows your password. Act now: sign in to FieldNotes and change your password on your Account page, or use \"Forgot password?\" on the sign-in page (it still works with this address). Either way this change is cancelled and everyone else is signed out.",
      '',
      'FieldNotes',
    ].join('\n'),
  };
}

/** A moment in an email: in UTC, since the server doesn't know where the reader is. */
const utc = (date: Date) =>
  `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(date)} (UTC)`;

/**
 * To the OLD address, once the change happened. `undo` is null when the
 * change was already locked at the new address (or it is too late). An email
 * that goes out late (the mail server was down) doesn't promise 3 whole days.
 */
export function emailChangedEmail(undo: { link: string; until: Date; lockFrom: Date } | null, now = new Date()): { subject: string; text: string } {
  const late = undo !== null && undo.until.getTime() - now.getTime() < (EMAIL_UNDO_DAYS * 24 - 1) * 60 * 60_000;
  // So late that the undo ends by itself before anyone could switch the link off.
  const lockable = undo !== null && undo.lockFrom < undo.until;
  return {
    subject: 'Your FieldNotes email address was changed',
    text: [
      'Hello,',
      '',
      'The email address of your FieldNotes account was changed, so this address no longer signs in to it. Other sign-ins were ended.',
      '',
      ...(undo
        ? [
            'If this was you, ignore this email and the link below: there is nothing to do.',
            '',
            `If this wasn't you, use the link below ${late ? `before ${utc(undo.until)}` : `within ${EMAIL_UNDO_DAYS} days`}. ${lockable ? `Don't wait: from ${utc(undo.lockFrom)}, whoever is signed in to the account can switch it off.` : "Don't wait."}`,
            '',
            `Open this link and press "Undo the change". It works once, without a password, until ${utc(undo.until)}:`,
            undo.link,
            '',
            'Undoing brings back this address and signs everyone out. The old password stops working, and a link to choose a new one is sent to this address. If you got this email more than once, use the newest one.',
            '',
            `Never forward this link: whoever has it can undo the change.${lockable ? ` If the change was yours and other people can read this mailbox, you can switch the link off from ${utc(undo.lockFrom)}: sign in and press "Lock this change now" on your Account page.` : ''}`,
          ]
        : [
            'If this was you, there is nothing to do.',
            "If it wasn't you, contact the person who runs your FieldNotes server straight away and ask them to deactivate the account, and tell your research lead. The change was locked or is too long ago, so it can't be undone with a link.",
          ]),
      '',
      'FieldNotes',
    ].join('\n'),
  };
}

/** To the OLD address, when someone signed in at the new one locks the change: the undo link is off. */
export function emailChangeLockedEmail(): { subject: string; text: string } {
  return {
    subject: 'The change of your FieldNotes email address is now permanent',
    text: [
      'Hello,',
      '',
      'The change of your FieldNotes email address was locked from the account itself, so the link we sent to this address can no longer undo it.',
      '',
      'If this was you, there is nothing to do.',
      "If it wasn't you, someone else is using your account. Contact the person who runs your FieldNotes server straight away and ask them to deactivate the account, and tell your research lead.",
      '',
      'FieldNotes',
    ].join('\n'),
  };
}

/** To the address that was new, when the change is undone from the previous one. */
export function emailChangeUndoneEmail(): { subject: string; text: string } {
  return {
    subject: 'A FieldNotes email address change was undone',
    text: [
      'Hello,',
      '',
      'A FieldNotes account that had been changed to use this email address has its previous address back: the change was undone with the link sent to that previous address. This address no longer signs in to it, everyone was signed out, and the password no longer works.',
      '',
      'If you undid it, there is nothing to do here.',
      "If you didn't, someone else can read your previous mailbox. Make that mailbox safe first (change its password), then use \"Forgot password?\" on the sign-in page with that address. If you can't get into that mailbox any more, ask the person who runs your FieldNotes server to deactivate the account.",
      '',
      'FieldNotes',
    ].join('\n'),
  };
}

/** The platform owner's test email ("Send test email" on the Accounts page). */
export function testEmail(input: { name: string }): { subject: string; text: string } {
  return {
    subject: 'FieldNotes test email',
    text: [
      `Hello ${input.name},`,
      '',
      'This is a test from your FieldNotes server. Email works: "Forgot password?" can send reset links.',
      '',
      'FieldNotes',
    ].join('\n'),
  };
}
