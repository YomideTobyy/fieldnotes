import { describe, expect, it } from 'vitest';
import { clock, partAt, partStarts } from './timeline.js';

describe('times on the recording', () => {
  it('reads as minutes and seconds, with hours when needed', () => {
    expect([0, 999, 75_000, 599_999, 3_675_000, -5].map(clock)).toEqual(['0:00', '0:00', '1:15', '9:59', '1:01:15', '0:00']);
  });
  it('finds the part a time is in', () => {
    const durations = [60_000, 30_000, 10_000];
    expect(partStarts(durations)).toEqual([0, 60_000, 90_000]);
    expect(partAt(durations, 0)).toEqual({ part: 0, ms: 0 });
    expect(partAt(durations, 59_999)).toEqual({ part: 0, ms: 59_999 });
    expect(partAt(durations, 60_000)).toEqual({ part: 1, ms: 0 });
    expect(partAt(durations, 95_000)).toEqual({ part: 2, ms: 5_000 });
    expect(partAt(durations, 999_000)).toEqual({ part: 2, ms: 10_000 });
    expect(partAt(durations, -10)).toEqual({ part: 0, ms: 0 });
    expect(partAt([], 5)).toBeNull();
  });
});
