import { describe, expect, it } from 'vitest';
import { reviewSource } from '../src/review.js';

const rules = (body: string, file = 'a.test.ts'): string[] => reviewSource(body, file).findings.map((f) => f.rule);
const inTest = (body: string, title = 'works'): string => `it(${JSON.stringify(title)}, async () => { ${body} });`;

describe('problems it must catch', () => {
  it.each([
    ['no assertion', inTest('save(1);'), ['no-assertion']],
    ['literal compared with itself', inTest('expect(true).toBe(true);'), ['always-true']],
    ['variable compared with itself', inTest('const v = run(); expect(v).toEqual(v);'), ['always-true']],
    ['only existence checked', inTest('expect(run()).toBeDefined();'), ['weak-assertions']],
    ['only the type checked', inTest('expect(typeof run()).toBe("number");'), ['weak-assertions']],
    ['generic class', inTest('expect(run()).toBeInstanceOf(Object);'), ['weak-assertions']],
    ['only a snapshot', inTest('expect(run()).toMatchSnapshot();'), ['snapshot-only']],
    ['failure swallowed', inTest('try { expect(run()).toBe(1); } catch { log(); }'), ['swallowed-failure']],
    ['every assertion in an if', inTest('const r = run(); if (r.ok) { expect(r.value).toBe(1); }'), ['conditional-assertion']],
    ['every assertion after &&', inTest('const r = run(); r.ok && expect(r.value).toBe(1);'), ['conditional-assertion']],
    ['rejects without await', inTest('expect(run()).rejects.toThrow("x");'), ['missing-await']],
    ['mock checked instead of code', `const fee = vi.fn(() => 0); ${inTest('expect(fee(1)).toBe(0);')}`, ['tests-the-mock']],
    ['focused test', 'it.only("a", () => { expect(run()).toBe(1); });', ['focused-test']],
    ['focused describe', 'describe.only("a", () => {});', ['focused-test']],
    ['skipped test', 'it.skip("a", () => { save(); });', ['skipped-test']],
    ['only checks that nothing is thrown', inTest('expect(() => run()).not.toThrow();'), ['only-no-throw']],
    ['element fetched but never checked', inTest('const b = screen.getByText("Pay"); click(b);'), ['no-assertion']],
    ['only checks that a function was called', inTest('expect(spy).toHaveBeenCalled();'), ['called-only']],
    ['title promises an error', inTest('expect(run()).toBe(1);', 'throws when offline'), ['title-mismatch']],
  ])('%s', (_name, code, expected) => {
    expect(rules(code)).toEqual(expected);
  });

  it('flags a copied test under a new title', () => {
    const found = reviewSource(`${inTest('expect(run(1)).toBe(1);', 'one')}\n${inTest('expect(run(1)).toBe(1);', 'two')}`, 'a.test.ts').findings;
    expect(found.map((f) => [f.rule, f.line, f.test])).toEqual([['duplicate-test', 2, 'two']]);
  });

  it('flags a Playwright web-first assertion without await', () => {
    const code = `import { test, expect } from '@playwright/test';\ntest('x', async ({ page }) => { expect(page.getByText('Paid')).toBeVisible(); });`;
    expect(rules(code)).toEqual(['missing-await']);
  });

  it('flags files with only happy paths', () => {
    const code = ['adds', 'saves', 'loads'].map((t, i) => inTest(`expect(run(${i})).toBe(${i});`, t)).join('\n');
    expect(rules(code)).toEqual(['happy-path-only']);
  });
});

describe('good tests it must leave alone', () => {
  it.each([
    ['exact value', inTest('expect(run()).toBe(1);')],
    ['weak check next to a strong one', inTest('expect(run()).toBeDefined(); expect(run()).toBe(1);')],
    ['yes/no function', inTest('expect(isValid("a")).toBeTruthy();')],
    ['inline snapshot', inTest('expect(run()).toMatchInlineSnapshot(`1`);')],
    ['specific class', inTest('expect(run()).toBeInstanceOf(ValidationError);')],
    ['was not called', inTest('expect(spy).not.toHaveBeenCalled();')],
    ['caching check', inTest('expect(get("a")).toBe(get("a"));')],
    ['catch that asserts', inTest('try { run(); expect.fail(); } catch (e) { expect(e.message).toBe("x"); }')],
    ['both branches assert', inTest('if (a) { expect(run()).toBe(1); } else { expect(run()).toBe(2); }')],
    ['awaited rejects', inTest('await expect(run()).rejects.toThrow("x");')],
    ['returned promise', inTest('return expect(run()).resolves.toBe(1);')],
    ['local helper that asserts', `function sameTotal(o) { expect(o.total).toBe(1); } ${inTest('sameTotal(run());')}`],
    ['imported test helper', `import pushState from './test-sequences/pushState'; ${inTest('pushState(history);')}`],
    ['node:assert', inTest('assert.equal(run(), 1);')],
    ['Cypress should', inTest('cy.get("#total").should("have.text", "40");')],
    ['supertest expect', inTest('await request(app).get("/").expect(200);')],
    ['element found by text', inTest('expect(await screen.findByText("Paid")).toBeDefined();')],
    ['waitFor with a query', inTest('click(b); await waitFor(() => screen.getByText("Paid"));')],
    ['awaited findBy', inTest('click(b); await screen.findByText("Paid");')],
    ['Chai property assertion', inTest('expect(run()).to.be.undefined;')],
    ['custom wait helper', inTest('click(b); await waitForMenuToClose(menu);')],
    ['export is a function', inTest('expect(typeof run).toBe("function");')],
    ['type-level assertion', inTest('type verify = Expect<Equal<A, B>>;')],
    ['expect.assertions guards the condition', inTest('expect.assertions(1); if (r.ok) { expect(r.value).toBe(1); }')],
    ['Vitest browser expect.element', inTest('await expect.element(app.total).toHaveValue(1);')],
    ['type test', inTest('// @ts-expect-error\nrun("a");')],
    ['title says it does not throw', inTest('expect(run()).toBe(1);', 'doesn’t throw when offline')],
    ['title about an error, checked by hand', inTest('expect(run().error).toBe("x");', 'throws when offline')],
    ['same body in another describe', `describe("a", () => { ${inTest('expect(run()).toBe(1);')} }); describe("b", () => { ${inTest('expect(run()).toBe(1);')} });`],
    ['not a test at all', 'test.beforeEach(() => { run(); }); const it2 = regex.test("a");'],
  ])('%s', (_name, code) => {
    expect(rules(code)).toEqual([]);
  });

  it('accepts a visibility check that finds the element by its text', () => {
    const code = `import { test, expect } from '@playwright/test';\ntest('x', async ({ page }) => { await expect(page.getByText('Paid')).toBeVisible(); });`;
    expect(rules(code)).toEqual([]);
    expect(rules(code.replace("getByText('Paid')", "locator('#root')"))).toEqual(['weak-assertions']);
  });
});

describe('reading test files', () => {
  it('names tests by their describe path and finds test.each', () => {
    const { tests } = reviewSource('describe("cart", () => { it.each([1])("adds %i", (n) => { expect(add(n)).toBe(n); }); it.each`a\n${1}`("tagged", () => { expect(x).toBe(1); }); });', 'a.test.ts');
    expect(tests.map((t) => t.name)).toEqual(['cart > adds %i', 'cart > tagged']);
  });

  it('marks tests inside a skipped describe as skipped', () => {
    const { tests } = reviewSource('describe.skip("cart", () => { it("a", () => {}); });', 'a.test.ts');
    expect(tests[0]!.skipped).toBe(true);
  });

  it('honours qe-ignore for the named rule only', () => {
    const code = (rule: string): string => `// qe-ignore ${rule}\nit("a", () => { save(); });`;
    expect(rules(code('no-assertion'))).toEqual([]);
    expect(rules(code('weak-assertions'))).toEqual(['no-assertion']);
  });

  it('reads JSX in .tsx and casts in .ts', () => {
    expect(rules('it("a", () => { render(<App />); expect(title()).toBe("x"); });', 'a.test.tsx')).toEqual([]);
    expect(rules('it("a", () => { expect(<number>run()).toBe(1); });')).toEqual([]);
  });
});
