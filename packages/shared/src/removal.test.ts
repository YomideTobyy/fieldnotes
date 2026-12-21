import { describe, expect, it } from 'vitest';
import { confirmCodeMatches, eraseInputSchema, MAX_VOID_REASON, removedItemsSchema, surveyReference, voidInputSchema } from './removal.js';

describe('voiding and erasing (Phase 11b)', () => {
  it('a void reason is one short line of plain text', () => {
    expect(voidInputSchema.parse({ reason: '  sent twice  ' })).toEqual({ reason: 'sent twice' });
    expect(voidInputSchema.safeParse({ reason: 'x'.repeat(MAX_VOID_REASON) }).success).toBe(true);
    for (const reason of ['', '   ', 'x'.repeat(MAX_VOID_REASON + 1), 'two\nlines', 'tab\there', 'bell\u0007', 'line\u2028separator']) {
      expect(voidInputSchema.safeParse({ reason }).success, JSON.stringify(reason)).toBe(false);
    }
    // Nothing else may come along.
    expect(voidInputSchema.safeParse({ reason: 'ok', voidedById: 'someone' }).success).toBe(false);
  });

  it('erasing needs the code and the password, both of a sane size', () => {
    expect(eraseInputSchema.safeParse({ confirmCode: 'DW-001', password: 'secret' }).success).toBe(true);
    expect(eraseInputSchema.safeParse({ confirmCode: '', password: 'secret' }).success).toBe(false);
    expect(eraseInputSchema.safeParse({ confirmCode: 'DW-001', password: '' }).success).toBe(false);
    expect(eraseInputSchema.safeParse({ confirmCode: 'x'.repeat(41), password: 'secret' }).success).toBe(false);
    expect(eraseInputSchema.safeParse({ confirmCode: 'DW-001', password: 'x'.repeat(1025) }).success).toBe(false);
  });

  it('the code typed matches without regard to spaces around it or capitals; nothing else matches', () => {
    expect(confirmCodeMatches(' dw-001 ', 'DW-001')).toBe(true);
    expect(confirmCodeMatches('DW-002', 'DW-001')).toBe(false);
    expect(confirmCodeMatches('DW-00', 'DW-001')).toBe(false);
    expect(surveyReference('0192f3a4-b5c6-7d8e-9f00-112233445566')).toBe('0192F3A4');
  });

  it('the list a phone gets holds ids only', () => {
    const id = '0192f3a4-b5c6-7d8e-9f00-112233445566';
    expect(removedItemsSchema.parse({ voided: [id], erased: [] })).toEqual({ voided: [id], erased: [] });
    expect(removedItemsSchema.safeParse({ voided: [], erased: [], answers: {} }).success).toBe(false);
    expect(removedItemsSchema.safeParse({ voided: ['not an id'], erased: [] }).success).toBe(false);
  });
});
