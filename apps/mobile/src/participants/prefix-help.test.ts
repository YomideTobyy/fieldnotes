import { describe, expect, it } from 'vitest';
import { missingPrefixHelp } from './prefix-help';

describe('missing participant prefix message (Phase 9)', () => {
  it('tells a field worker who can give them one, where, and what to tap afterwards', () => {
    const text = missingPrefixHelp('Water study', 'COLLECTOR');
    expect(text).toContain('"Water study"');
    expect(text).toContain('Only a research lead of this project');
    expect(text).toContain('Team page');
    expect(text).toContain('Update forms');
  });

  it('tells a research lead they can set it themselves', () => {
    const text = missingPrefixHelp('Water study', 'OWNER');
    expect(text).toContain('You are a research lead here');
    expect(text).toContain('next to your name');
    expect(text).toContain('Update forms');
  });
});
