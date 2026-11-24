import { describe, expect, it } from 'vitest';
import {
  formatJoinCode,
  JOIN_CODE_ALPHABET,
  joinSchema,
  normalizeJoinCode,
} from './auth.js';

describe('join codes', () => {
  it('compares codes however they are typed', () => {
    expect(normalizeJoinCode(' k7mp-q2xr ')).toBe('K7MPQ2XR');
    expect(normalizeJoinCode('K7MP Q2XR')).toBe('K7MPQ2XR');
    expect(normalizeJoinCode('k7mp--q2xr')).toBe('K7MPQ2XR');
  });

  it('shows codes in groups of four', () => {
    expect(formatJoinCode('K7MPQ2XR')).toBe('K7MP-Q2XR');
    expect(formatJoinCode('ABCDEFGHJK')).toBe('ABCD-EFGH-JK');
    expect(formatJoinCode('ABCD')).toBe('ABCD');
  });

  it('uses no characters that look alike', () => {
    for (const confusing of ['0', 'O', '1', 'I', 'L']) {
      expect(JOIN_CODE_ALPHABET).not.toContain(confusing);
    }
  });

  it('accepts a sign-up with any spelling of the code, and refuses a blank one', () => {
    const base = { email: ' New@Example.com ', password: 'a-good-password', name: 'New person' };
    expect(joinSchema.parse({ ...base, joinCode: 'k7mp-q2xr' })).toEqual({
      email: 'new@example.com',
      password: 'a-good-password',
      name: 'New person',
      joinCode: 'K7MPQ2XR',
    });
    expect(joinSchema.safeParse({ ...base, joinCode: ' - ' }).success).toBe(false);
    expect(joinSchema.safeParse({ ...base, joinCode: 'x'.repeat(65) }).success).toBe(false);
    expect(joinSchema.safeParse({ ...base, password: 'short', joinCode: 'K7MPQ2XR' }).success).toBe(false);
  });
});
