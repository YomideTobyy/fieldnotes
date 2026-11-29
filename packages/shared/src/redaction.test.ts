import { describe, expect, it } from 'vitest';
import type { Question } from './form-definition.js';
import { createRedactor, emptyRedactionCounts, isPersonalQuestion } from './redaction.js';

const redact = (text: string, names: string[] = []) => createRedactor(names)(text);

describe('redaction', () => {
  describe('patterns', () => {
    it('removes email addresses and web links', () => {
      const r = redact('Write to thandi.m+survey@example.com or see https://example.org/x?y=1 and www.site.co.za.');
      expect(r.text).toBe('Write to [EMAIL] or see [LINK] and [LINK].');
      expect(r.counts).toMatchObject({ email: 1, url: 2 });
    });

    it('removes phone numbers in the usual ways of writing them', () => {
      for (const phone of ['+27 82 123 4567', '082-123-4567', '(021) 555 1234', '0821234567', '+1.415.555.0100']) {
        const r = redact(`Call me on ${phone} please`);
        expect(r.text, phone).toBe('Call me on [PHONE] please');
        expect(r.counts.phone).toBe(1);
      }
    });

    it('removes 13-digit ID numbers', () => {
      const r = redact('My ID is 8001015009087.');
      expect(r.text).toBe('My ID is [ID NUMBER].');
      expect(r.counts.idNumber).toBe(1);
    });

    it('keeps short numbers: ages, years, prices, counts', () => {
      const text = 'We are 6 people since 2019, water costs R150 a month, the tap is 2.5 km away.';
      expect(redact(text).text).toBe(text);
    });
  });

  describe('known names', () => {
    const names = ['Thandiwe Mokoena', "Seán O'Brien", 'Hope Dlamini', 'Zoë Nkosi'];

    it('removes full names in any letter case, and capitalised name parts', () => {
      const r = redact('thandiwe mokoena said Thandiwe will help; Mokoena agreed.', names);
      expect(r.text).toBe('[NAME] said [NAME] will help; [NAME] agreed.');
      expect(r.counts.name).toBe(3);
    });

    it('handles accents and apostrophes in names', () => {
      expect(redact("Ask Seán O'Brien or Zoë", names).text).toBe('Ask [NAME] or [NAME]');
    });

    it('only replaces whole words', () => {
      expect(redact('Thandiwes and Mokoenaville stay', names).text).toBe('Thandiwes and Mokoenaville stay');
    });

    it('a name that is also a word is removed only when capitalised', () => {
      expect(redact('We hope Hope comes back', names).text).toBe('We hope [NAME] comes back');
    });

    it('ignores very short names (they would match too much)', () => {
      expect(redact('An ox and a cart', ['An', 'Ox Li']).text).toBe('An ox and a cart');
    });

    it('treats regex characters in names literally', () => {
      expect(redact('Smith (Jr) came; Smith J came', ['Smith (Jr)']).text).toBe('[NAME] came; [NAME] J came');
    });
  });

  it('adds counts up across answers', () => {
    const redactor = createRedactor(['Ada Lovelace']);
    const counts = emptyRedactionCounts();
    redactor('Ada called 0821234567', counts);
    redactor('Lovelace wrote ada@example.com', counts);
    expect(counts).toEqual({ email: 1, url: 0, phone: 1, idNumber: 0, name: 2 });
  });

  describe('isPersonalQuestion', () => {
    const q = (label: string, personal?: boolean): Question =>
      ({ id: 'q', type: 'short_text', label, required: false, ...(personal === undefined ? {} : { personal }) }) as Question;

    it('honours the personal flag', () => {
      expect(isPersonalQuestion(q('Favourite colour', true))).toBe(true);
    });

    it('recognises personal questions by their label', () => {
      for (const label of ['Respondent name', 'Surname', 'Cell phone number', 'E-mail', 'Home address', 'ID number', 'WhatsApp']) {
        expect(isPersonalQuestion(q(label)), label).toBe(true);
      }
      for (const label of ['What problems do you face with water?', 'Household size', 'Comments']) {
        expect(isPersonalQuestion(q(label)), label).toBe(false);
      }
    });
  });
});
