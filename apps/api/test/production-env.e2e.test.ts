import { describe, expect, it } from 'vitest';
import { validateEnv } from '../src/config/env.js';

// On a real server (APP_ENV=production) the API refuses to start while a
// setting is missing or still a placeholder from .env.production.example.

const local = {
  DATABASE_URL: 'postgresql://fieldnotes:fieldnotes@127.0.0.1:5432/fieldnotes',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_SECRET: 'local-development-secret-at-least-32-characters',
};

describe('API settings in production', () => {
  it('locally, the friendly defaults still work (no production checks)', () => {
    expect(() => validateEnv(local)).not.toThrow();
  });

  it('APP_ENV=production: placeholders and missing settings stop the start, each named, no values shown', () => {
    const run = () =>
      validateEnv({
        ...local,
        APP_ENV: 'production',
        JWT_SECRET: 'CHANGE_ME_to_a_long_random_value_from_the_command',
        DATABASE_URL: 'postgresql://fieldnotes:CHANGE_ME@postgres:5432/fieldnotes',
      });
    expect(run).toThrow(/Invalid environment configuration/);
    const message = (() => {
      try {
        run();
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    })();
    for (const name of ['JWT_SECRET', 'DATABASE_URL', 'REDIS_URL', 'PLATFORM_OWNER_EMAIL', 'TRUST_PROXY']) expect(message).toContain(name);
    expect(message).not.toContain('CHANGE_ME');
  });

  it('a complete production setup starts', () => {
    const env = validateEnv({
      APP_ENV: 'production',
      DATABASE_URL: 'postgresql://fieldnotes:Vb7kQ2mZx9Lp4Rt8Ws1@postgres:5432/fieldnotes',
      REDIS_URL: 'redis://:Hn3cX8vQ5zT1bY6pK0w@redis:6379',
      JWT_SECRET: 'q8Zt3vK1mP0xYw7RcB5nLs2Hd9Fj4Ga6Ue',
      PLATFORM_OWNER_EMAIL: 'researcher@university.ac.za',
      TRUST_PROXY: 'loopback,uniquelocal',
    });
    expect(env.TRUST_PROXY).toBe('loopback,uniquelocal');
    expect(env.PLATFORM_OWNER_EMAIL).toBe('researcher@university.ac.za');
  });
});
