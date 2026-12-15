import { describe, expect, it } from 'vitest';
import {
  apiProductionProblems,
  isProduction,
  looksLikePlaceholder,
  webProductionProblems,
  emailStatusLine,
  workerProductionProblems,
} from './production-config.js';

const good = {
  APP_ENV: 'production',
  JWT_SECRET: 'q8Zt3vK1mP0xYw7RcB5nLs2Hd9Fj4Ga6Ue',
  DATABASE_URL: 'postgresql://fieldnotes:Vb7kQ2mZx9Lp4Rt8Ws1@postgres:5432/fieldnotes',
  REDIS_URL: 'redis://:Hn3cX8vQ5zT1bY6pK0w@redis:6379',
  PLATFORM_OWNER_EMAIL: 'researcher@university.ac.za',
  TRUST_PROXY: 'loopback,uniquelocal',
  CORS_ORIGINS: '',
};

const paths = (problems: { path: string }[]) => problems.map((p) => p.path);

describe('production settings', () => {
  it('only APP_ENV=production turns the checks on', () => {
    expect(isProduction({ APP_ENV: 'production' })).toBe(true);
    expect(isProduction({ APP_ENV: ' Production ' })).toBe(true);
    expect(isProduction({ NODE_ENV: 'production' })).toBe(false);
    expect(isProduction({})).toBe(false);
  });

  it('recognises the placeholders from the example files', () => {
    for (const value of ['change-me', 'CHANGE_ME_to_a_long_random_value', 'replace-with-openai-key', 'you@example.com', '<your key>', 'xxxx', 'your-password']) {
      expect(looksLikePlaceholder(value), value).toBe(true);
    }
    expect(looksLikePlaceholder('q8Zt3vK1mP0xYw7RcB5nLs2Hd9Fj4Ga6Ue')).toBe(false);
    expect(looksLikePlaceholder('researcher@university.ac.za')).toBe(false);
  });

  it('accepts a complete production setup', () => {
    expect(apiProductionProblems(good)).toEqual([]);
    expect(workerProductionProblems({ ...good, OPENAI_API_KEY: '' })).toEqual([]);
    expect(webProductionProblems({ ...good, API_URL: 'http://api:3000', PUBLIC_WEB_URL: 'https://fieldnotes.example.org' })).toEqual([]);
  });

  it('the API refuses placeholders, missing passwords, no owner email, no proxy setting, http origins', () => {
    const problems = apiProductionProblems({
      ...good,
      JWT_SECRET: 'change-me-change-me-change-me-change-me',
      DATABASE_URL: 'postgresql://fieldnotes:change-me@postgres:5432/fieldnotes',
      REDIS_URL: 'redis://redis:6379',
      PLATFORM_OWNER_EMAIL: '',
      TRUST_PROXY: 'false',
      CORS_ORIGINS: 'http://fieldnotes.example.org',
    });
    expect(paths(problems)).toEqual(['JWT_SECRET', 'DATABASE_URL', 'REDIS_URL', 'PLATFORM_OWNER_EMAIL', 'TRUST_PROXY', 'CORS_ORIGINS']);
    // Messages never contain the values themselves.
    expect(JSON.stringify(problems)).not.toMatch(/change-me|fieldnotes\.example/);
    expect(paths(apiProductionProblems({ ...good, DATABASE_URL: 'postgresql://fieldnotes:short@postgres/fieldnotes' }))).toEqual(['DATABASE_URL']);
    expect(paths(apiProductionProblems({ ...good, PLATFORM_OWNER_EMAIL: 'you@example.com' }))).toEqual(['PLATFORM_OWNER_EMAIL']);
  });

  it('the worker refuses a placeholder AI key (empty is fine: no AI themes)', () => {
    expect(paths(workerProductionProblems({ ...good, OPENAI_API_KEY: 'replace-with-your-openai-key' }))).toEqual(['OPENAI_API_KEY']);
  });

  it('the dashboard needs the API address, a Redis password and secure cookies', () => {
    expect(paths(webProductionProblems({ REDIS_URL: 'redis://redis:6379', COOKIE_SECURE: 'false' }))).toEqual(['API_URL', 'REDIS_URL', 'PUBLIC_WEB_URL', 'COOKIE_SECURE']);
  });

  it('the dashboard needs its own https:// address for reset links (Phase 9)', () => {
    const web = { ...good, API_URL: 'http://api:3000' };
    expect(paths(webProductionProblems({ ...web, PUBLIC_WEB_URL: 'http://fieldnotes.example.org' }))).toEqual(['PUBLIC_WEB_URL']);
  });

  it('email recovery (Phase 9): off is fine, half set or placeholders are refused, links must be https', () => {
    const smtp = {
      SMTP_HOST: 'smtp.mail.example.net',
      SMTP_PORT: '587',
      SMTP_USER: 'fieldnotes',
      SMTP_PASSWORD: 'q8Zt3vK1mP0xYw7RcB5n',
      SMTP_FROM: 'FieldNotes <no-reply@mail.example.net>',
      PUBLIC_WEB_URL: 'https://fieldnotes.mail.example.net',
    };
    expect(apiProductionProblems({ ...good, ...smtp })).toEqual([]);
    expect(workerProductionProblems({ ...good, ...smtp })).toEqual([]);
    expect(paths(apiProductionProblems({ ...good, SMTP_HOST: 'smtp.mail.example.net' }))).toEqual(['SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'PUBLIC_WEB_URL']);
    expect(paths(workerProductionProblems({ ...good, ...smtp, SMTP_PASSWORD: 'change-me' }))).toEqual(['SMTP_PASSWORD']);
    expect(paths(apiProductionProblems({ ...good, ...smtp, PUBLIC_WEB_URL: 'http://fieldnotes.mail.example.net' }))).toEqual(['PUBLIC_WEB_URL']);
    expect(emailStatusLine({})).toMatch(/OFF/);
    expect(emailStatusLine(smtp)).toMatch(/: on/);
    expect(emailStatusLine(smtp)).not.toContain(smtp.SMTP_PASSWORD);
  });
});
