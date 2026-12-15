import { describe, expect, it } from 'vitest';
import { participantPrefixSchema, suggestParticipantPrefix } from './projects.js';

describe('suggested participant prefixes (Phase 9)', () => {
  it('initials of the project name, up to three', () => {
    expect(suggestParticipantPrefix('Livelihoods of migrants')).toBe('LOM');
    expect(suggestParticipantPrefix('Water study 2026 in Cape Town')).toBe('WS2');
    expect(suggestParticipantPrefix('Ọjà research')).toBe('OR'); // accents dropped
    expect(suggestParticipantPrefix('   ')).toBe('RL');
    expect(suggestParticipantPrefix('!!!')).toBe('RL');
  });

  it('a number when the prefix is taken in the project; always a valid prefix', () => {
    expect(suggestParticipantPrefix('Livelihoods of migrants', ['LOM'])).toBe('LOM2');
    expect(suggestParticipantPrefix('Livelihoods of migrants', ['lom', 'LOM2'])).toBe('LOM3');
    for (const name of ['Livelihoods of migrants', '', 'a b c d e f']) {
      expect(participantPrefixSchema.safeParse(suggestParticipantPrefix(name, ['RL', 'ABC'])).success).toBe(true);
    }
  });
});
