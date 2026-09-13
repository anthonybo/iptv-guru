import { describe, it, expect } from 'vitest';
import { describeMovedToWorking } from './testRunStore';

describe('describeMovedToWorking', () => {
  // The exact case that looked wrong on screen: Passed 0, Partial 1, and a
  // footer that just said "1 moved to Working".
  it('names partial when only a partial moved', () => {
    expect(describeMovedToWorking({ passed: 0, partial: 1 })).toBe('1 partial moved to Working');
  });

  it('names passed when only passes moved', () => {
    expect(describeMovedToWorking({ passed: 3, partial: 0 })).toBe('3 passed moved to Working');
  });

  it('names both when both moved', () => {
    expect(describeMovedToWorking({ passed: 3, partial: 1 })).toBe('3 passed + 1 partial moved to Working');
  });

  it('returns null when nothing changed bucket', () => {
    expect(describeMovedToWorking({ passed: 0, partial: 0 })).toBeNull();
    expect(describeMovedToWorking(0)).toBeNull();
    expect(describeMovedToWorking(null)).toBeNull();
    expect(describeMovedToWorking(undefined)).toBeNull();
  });

  // Older runs stored a bare number; the drawer must not break on them.
  it('still handles a plain number', () => {
    expect(describeMovedToWorking(2)).toBe('2 passed moved to Working');
  });
});
