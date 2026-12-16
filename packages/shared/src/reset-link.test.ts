import { describe, expect, it } from 'vitest';
import { resetLinkUrl, resetTokenSchema, tokenFromResetHash } from './auth.js';

const token = 'A'.repeat(20) + '-_' + 'b9'.repeat(10) + 'z';

describe('reset links (Phase 9)', () => {
  it('puts the token after "#" so it never reaches a server log, and reads it back', () => {
    expect(token).toHaveLength(43);
    const url = resetLinkUrl('https://fieldnotes.example.org/', token);
    expect(url).toBe(`https://fieldnotes.example.org/reset-password#token=${token}`);
    expect(tokenFromResetHash(new URL(url).hash)).toBe(token);
  });

  it('refuses cut-off or odd tokens', () => {
    expect(tokenFromResetHash('#token=' + token.slice(0, 40))).toBeNull();
    expect(tokenFromResetHash('#token=' + token.slice(0, 42) + '!')).toBeNull();
    expect(tokenFromResetHash('')).toBeNull();
    expect(resetTokenSchema.safeParse(token + 'x').success).toBe(false);
  });
});
