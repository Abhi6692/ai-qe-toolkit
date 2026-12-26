import { describe, expect, it } from 'vitest';
import { compareTests } from '../src/diff.js';
import { reviewSource } from '../src/review.js';

const compare = (before: string, after: string, sourceChanged = false): string[] =>
  compareTests(reviewSource(before, 'a.test.ts').tests, reviewSource(after, 'a.test.ts').tests, 'a.test.ts', sourceChanged)
    .map((f) => `${f.severity} ${f.rule}`);
const t = (body: string): string => `it("total", () => { ${body} });`;
const original = t('expect(total()).toBe(290);');

describe('edits that make a test easier to pass', () => {
  it.each([
    ['skipped', 'it.skip("total", () => { expect(total()).toBe(290); });', 'error newly-skipped'],
    ['assertion removed', t('total();'), 'error assertion-removed'],
    ['exact check replaced by a weak one', t('expect(total()).toBeDefined();'), 'error assertion-weakened'],
    ['expected value edited, code untouched', t('expect(total()).toBe(250);'), 'error expected-changed'],
    ['test deleted', '', 'warning test-removed'],
  ])('%s', (_name, after, expected) => {
    expect(compare(original, after)).toEqual([expected]);
  });

  it('only warns about a new expected value when the code changed too', () => {
    expect(compare(original, t('expect(total()).toBe(250);'), true)).toEqual(['warning expected-changed']);
  });

  it('says nothing about unchanged, reordered or stronger tests', () => {
    const two = t('expect(a()).toBe(1); expect(b()).toBe(2);');
    expect(compare(two, t('expect(b()).toBe(2); expect(a()).toBe(1);'))).toEqual([]);
    expect(compare(t('expect(a()).toBeDefined();'), t('expect(a()).toBe(1);'))).toEqual([]);
    expect(compare(original, t('expect(total()).toBe(290); expect(fee()).toBe(40);'))).toEqual([]);
  });

  it('counts repeated assertions, so dropping one of two is noticed', () => {
    expect(compare(t('expect(a()).toBe(1); run(); expect(a()).toBe(1);'), t('run(); expect(a()).toBe(1);'))).toEqual(['error assertion-removed']);
  });
});
