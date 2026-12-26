import { describe, expect, it } from 'vitest';
import { edges, findLimits } from '../src/limits.js';

const range = (t: string) => findLimits(t).map((l) => [l.min, l.max]);

describe('findLimits', () => {
  it.each([
    ['at least 10 characters', [[10, undefined]]],
    ['The name cannot be longer than 50 characters', [[undefined, 50]]],
    ['The value can’t be less than 6', [[6, undefined]]],
    ['between ₹500 and ₹50,000', [[500, 50000]]],
    ['at least 1 and no more than 5 files', [[1, 5]]],
    ['up to 10 MB', [[undefined, 10]]],
  ])('%s', (t, expected) => expect(range(t)).toEqual(expected));

  it.each(['Released on 12 May 2024', 'It shows "Error 404"', 'It works on iPhone 15', 'Step 3 opens'])('leaves "%s" alone', (t) => expect(range(t)).toEqual([]));

  it('uses "just under" where there is no next value', () => {
    expect(edges(findLimits('expires after 30 minutes')[0]!).map((e) => e.label)).toEqual(['just under 30 minutes', 'just over 30 minutes']);
  });
});
