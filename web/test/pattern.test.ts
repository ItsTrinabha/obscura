import { expect, it } from 'vitest';
import { COLOURS, patternFor } from '../src/pattern';

const A = 'zgaizyro2345abcdzgaizyro2345abcd';

it('is stable for the same ID and has nine cells', () => {
  expect(patternFor(A)).toEqual(patternFor(A));
  expect(patternFor(A).cells).toHaveLength(9);
});

it('changes when any of the first ten characters change', () => {
  for (let i = 0; i < 10; i++) {
    const other = A.slice(0, i) + (A[i] === 'b' ? 'c' : 'b') + A.slice(i + 1);
    expect(patternFor(other)).not.toEqual(patternFor(A));
  }
});

it('reaches every colour and survives malformed IDs', () => {
  const seen = new Set([...'abcdefghijklmnopqrstuvwxyz234567'].map((c) => patternFor('a'.repeat(9) + c).colour));
  expect(seen.size).toBe(COLOURS.length);
  expect(patternFor('').cells).toHaveLength(9);
});
