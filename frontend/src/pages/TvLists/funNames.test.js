import { describe, expect, it } from 'vitest';
import { funName, FIRST, LAST, READY } from './funNames';

describe('funName', () => {
  it('gives plenty of different names, all short enough to read on a TV', () => {
    const names = new Set(Array.from({ length: 300 }, () => funName()));
    expect(names.size).toBeGreaterThan(150);
    for (const n of names) expect(n.length).toBeLessThanOrEqual(28);
    for (const words of [FIRST, LAST, READY]) expect(new Set(words).size).toBe(words.length);
  });
  it('skips a name another list has, whatever its case, and adds a number when it must', () => {
    const rolls = [0.1, 0, 0.1, 0.5]; // ready-made: the first one, then a later one
    let i = 0;
    expect(funName([READY[0].toUpperCase()], () => rolls[i++])).toBe(READY[Math.floor(READY.length / 2)]);
    expect(funName([READY[0], `${READY[0]} 2`], () => 0)).toBe(`${READY[0]} 3`);
  });
});
