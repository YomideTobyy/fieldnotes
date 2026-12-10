import { describe, expect, it } from 'vitest';
import { validateWorkerEnv } from '../src/env.js';

describe('worker settings in production', () => {
  const base = { DATABASE_URL: 'postgresql://fieldnotes:fieldnotes@127.0.0.1:5432/fieldnotes', REDIS_URL: 'redis://127.0.0.1:6379' };

  it('locally: no production checks', () => {
    expect(() => validateWorkerEnv(base)).not.toThrow();
  });

  it('APP_ENV=production: missing passwords and a placeholder AI key stop the start', () => {
    expect(() => validateWorkerEnv({ ...base, APP_ENV: 'production', OPENAI_API_KEY: 'replace-with-your-openai-key' })).toThrow(
      /DATABASE_URL[\s\S]*REDIS_URL[\s\S]*OPENAI_API_KEY/,
    );
    expect(() =>
      validateWorkerEnv({
        APP_ENV: 'production',
        DATABASE_URL: 'postgresql://fieldnotes:Vb7kQ2mZx9Lp4Rt8Ws1@postgres:5432/fieldnotes',
        REDIS_URL: 'redis://:Hn3cX8vQ5zT1bY6pK0w@redis:6379',
        OPENAI_API_KEY: '',
      }),
    ).not.toThrow();
  });
});
