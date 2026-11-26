import { describe, expect, it } from 'vitest';
import { analysisResultSchema, shareCharacters, shortenText } from './analyses.js';

describe('sharing one request between many interviews', () => {
  it('everything fits: nothing is shortened', () => {
    expect(shareCharacters([100, 200, 300], 1000)).toEqual([100, 200, 300]);
  });

  it('too much: short ones stay whole, long ones share what is left equally', () => {
    // 1,000 for 4: a share of 250. The 100 and 200 fit; 700 is left for the two long ones.
    expect(shareCharacters([5000, 100, 200, 9000], 1000)).toEqual([350, 100, 200, 350]);
    const limits = shareCharacters([50_000, 60_000, 70_000], 90_000);
    expect(limits).toEqual([30_000, 30_000, 30_000]);
    expect(limits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(90_000);
  });

  it('cuts at a word, and says so', () => {
    expect(shortenText('short', 10)).toBe('short');
    const cut = shortenText('I came by road with my cousin and it took three days', 30);
    expect(cut.length).toBeLessThanOrEqual(30);
    expect(cut).toBe('I came by road with my [...]');
  });
});

describe('analysis results', () => {
  it('older results (before participants were linked) still read', () => {
    const old = { summary: 'S', themes: [{ title: 'T', description: 'D', answerCount: 1, submissionIds: [], quotes: [] }] };
    expect(analysisResultSchema.parse(old).themes[0]!.participantIds).toEqual([]);
  });
});
