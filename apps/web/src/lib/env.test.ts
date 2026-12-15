import { describe, expect, it } from 'vitest';
import { webEnv } from './env';

describe('dashboard settings in production', () => {
  it('locally: no production checks', () => {
    expect(webEnv({ REDIS_URL: 'redis://127.0.0.1:6379' }).apiUrl).toBe('http://127.0.0.1:3000');
  });

  it('APP_ENV=production: the API address, a Redis password and secure cookies are required', () => {
    expect(() => webEnv({ APP_ENV: 'production', REDIS_URL: 'redis://redis:6379', COOKIE_SECURE: 'false' })).toThrow(
      /API_URL[\s\S]*REDIS_URL[\s\S]*COOKIE_SECURE/,
    );
    const base = { APP_ENV: 'production', API_URL: 'http://api:3000', REDIS_URL: 'redis://:Hn3cX8vQ5zT1bY6pK0w@redis:6379' };
    // Phase 9: its own https:// address, for password reset links.
    expect(() => webEnv(base)).toThrow(/PUBLIC_WEB_URL/);
    expect(() => webEnv({ ...base, PUBLIC_WEB_URL: 'http://fieldnotes.example.org' })).toThrow(/PUBLIC_WEB_URL/);
    const env = webEnv({ ...base, PUBLIC_WEB_URL: 'https://fieldnotes.example.org/' });
    expect(env.apiUrl).toBe('http://api:3000');
    expect(env.publicWebUrl).toBe('https://fieldnotes.example.org');
  });
});

describe('the public API address (Team page)', () => {
  it('is shown without a trailing slash, and must be https:// in production', () => {
    expect(webEnv({ REDIS_URL: 'redis://127.0.0.1:6379', PUBLIC_API_URL: 'http://192.168.1.20:3000/' }).publicApiUrl).toBe('http://192.168.1.20:3000');
    expect(() =>
      webEnv({ APP_ENV: 'production', API_URL: 'http://api:3000', REDIS_URL: 'redis://:Hn3cX8vQ5zT1bY6pK0w@redis:6379', PUBLIC_WEB_URL: 'https://fieldnotes.example.org', PUBLIC_API_URL: 'http://fieldnotes-api.example.org' }),
    ).toThrow(/PUBLIC_API_URL/);
  });
});
