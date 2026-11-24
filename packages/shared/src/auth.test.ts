import { describe, expect, it } from 'vitest';
import {
  formatJoinCode,
  JOIN_CODE_ALPHABET,
  joinProjectSchema,
  normalizeJoinCode,
  registerSchema,
} from './auth.js';
import { createProjectSchema, PROJECT_ROLE_LABELS, updateMemberSchema, updateProjectSchema } from './projects.js';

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

  it('joining accepts any spelling of the code, and refuses a blank one', () => {
    expect(joinProjectSchema.parse({ code: 'k7mp-q2xr' })).toEqual({ code: 'K7MPQ2XR' });
    expect(joinProjectSchema.safeParse({ code: ' - ' }).success).toBe(false);
    expect(joinProjectSchema.safeParse({ code: 'x'.repeat(65) }).success).toBe(false);
    expect(joinProjectSchema.safeParse({ code: 'K7MPQ2XR', projectId: 'x' }).success).toBe(false);
  });
});

describe('accounts and projects', () => {
  it('sign-up needs only email, password and name; a role sent along is dropped', () => {
    const parsed = registerSchema.parse({ email: ' New@Example.com ', password: 'a-good-password', name: ' N ', role: 'ADMIN' });
    expect(parsed).toEqual({ email: 'new@example.com', password: 'a-good-password', name: 'N' });
  });

  it('projects need a name; descriptions can be cleared', () => {
    expect(createProjectSchema.parse({ name: '  Water study ' })).toEqual({ name: 'Water study' });
    expect(createProjectSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(createProjectSchema.safeParse({ name: 'x', joinCode: 'ABCDEFGH' }).success).toBe(false);
    expect(updateProjectSchema.parse({ description: null })).toEqual({ description: null });
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
  });

  it('roles are OWNER or COLLECTOR, shown as research lead and field worker', () => {
    expect(updateMemberSchema.safeParse({ role: 'ADMIN' }).success).toBe(false);
    expect(PROJECT_ROLE_LABELS).toEqual({ OWNER: 'Research lead', COLLECTOR: 'Field worker' });
  });
});
