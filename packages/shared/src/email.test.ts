import { describe, expect, it } from 'vitest';
import { emailConfig, passwordResetEmail } from './email.js';

const full = {
  SMTP_HOST: 'smtp.example.net',
  SMTP_PORT: '587',
  SMTP_USER: 'fieldnotes',
  SMTP_PASSWORD: 'q8Zt3vK1mP0xYw7R',
  SMTP_FROM: 'FieldNotes <no-reply@example.net>',
  PUBLIC_WEB_URL: 'https://fieldnotes.example.net/',
};

describe('email settings (Phase 9)', () => {
  it('none set: off (PUBLIC_WEB_URL alone does not turn it on)', () => {
    expect(emailConfig({})).toEqual({ status: 'off' });
    expect(emailConfig({ SMTP_HOST: '  ', PUBLIC_WEB_URL: 'https://x.example.net' })).toEqual({ status: 'off' });
  });

  it('all set: on', () => {
    expect(emailConfig(full)).toEqual({
      status: 'on',
      settings: { host: 'smtp.example.net', port: 587, user: 'fieldnotes', password: 'q8Zt3vK1mP0xYw7R', from: 'FieldNotes <no-reply@example.net>', publicWebUrl: 'https://fieldnotes.example.net' },
    });
    expect(emailConfig({ ...full, SMTP_FROM: 'no-reply@example.net' }).status).toBe('on');
  });

  it('half set: refused, naming each missing setting and never a value', () => {
    const result = emailConfig({ SMTP_HOST: 'smtp.example.net', SMTP_PASSWORD: 'secret-value-1' });
    expect(result.status).toBe('invalid');
    const paths = result.status === 'invalid' ? result.problems.map((p) => p.path) : [];
    expect(paths).toEqual(['SMTP_PORT', 'SMTP_USER', 'SMTP_FROM', 'PUBLIC_WEB_URL']);
    expect(JSON.stringify(result)).not.toContain('secret-value-1');
  });

  it('checks the port, the sender and the link address', () => {
    const bad = emailConfig({ ...full, SMTP_PORT: '99999', SMTP_FROM: 'not an address', PUBLIC_WEB_URL: 'fieldnotes' });
    expect(bad.status === 'invalid' && bad.problems.map((p) => p.path)).toEqual(['SMTP_PORT', 'SMTP_FROM', 'PUBLIC_WEB_URL']);
  });

  it('the reset email has the link and never a password', () => {
    const mail = passwordResetEmail({ email: 'eno@example.net', link: 'https://x.example.net/reset-password#token=abc', minutes: 60, requestedByPlatformOwner: false });
    expect(mail.text).toContain('https://x.example.net/reset-password#token=abc');
    expect(mail.text).toContain('within 60 minutes');
    expect(mail.text).toContain('Never forward this link');
    expect(mail.text).toContain('Someone (hopefully you) asked');
    expect(mail.text.toLowerCase()).not.toMatch(/your (new )?password is/);
  });

  it('says when the platform owner asked, and carries no text anyone else chose (Phase 9g review)', () => {
    const mail = passwordResetEmail({ email: 'eno@example.net', link: 'https://x.example.net/reset-password#token=abc', minutes: 60, requestedByPlatformOwner: true });
    expect(mail.text).toContain('The platform owner of this FieldNotes server asked for this email');
    expect(mail.text).toContain("They don't see this link.");
    // Only the address (which nobody but its owner can change), the link and fixed words.
    expect(mail.text.split('\n')[0]).toBe('Hello,');
  });
});
