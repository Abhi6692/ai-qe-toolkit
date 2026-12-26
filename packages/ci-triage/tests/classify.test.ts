import { describe, expect, it } from 'vitest';
import { classify, shape } from '../src/classify.js';
import { changeFor, parseDiff } from '../src/diff.js';
import { frames, isTestPath } from '../src/frames.js';
import { JAVA_APP, MISMATCH, PYTHON_APP, diff, fail } from './cases.js';

const at = (f: ReturnType<typeof fail>, d?: string) => classify(f, d === undefined ? undefined : parseDiff(d));

describe('from the log alone', () => {
  it.each([
    ['Error: connect ECONNREFUSED 127.0.0.1:5432', 'Nothing answered'],
    ['page.goto: net::ERR_NAME_NOT_RESOLVED at http://app.test/', 'host name'],
    ['OSError: [Errno 28] No space left on device', 'disk is full'],
    ["browserType.launch: Executable doesn't exist at /ms-playwright/chromium", 'browser did not start'],
    ['Error: 503 Service Unavailable', 'gateway'],
    ["Cannot find module 'express' from 'app.test.js'", '"express" is not installed'],
    ["E   ModuleNotFoundError: No module named 'yaml'", '"yaml" is not installed'],
  ])('sends %s to the environment', (body, why) => {
    const v = at(fail(body));
    expect(v.cause).toBe('environment');
    expect(v.why).toContain(why);
  });

  it('does not call a missing file of the project an install problem', () => {
    expect(at(fail("Error: Cannot find module './cart' from 'cart.test.js'")).cause).not.toBe('environment');
  });
  it('does not mistake an expected connection error for a real one', () => {
    expect(at(fail("AssertionError: wrong error\nExpected: ECONNREFUSED\nReceived: undefined\n ❯ tests/net.test.ts:4:1")).cause).toBe('unsure');
  });
  it('does not read the quoted source code as the error', () => {
    expect(at(fail("AssertionError: expected 1 to be 2\n  3 | it('survives ECONNREFUSED', () => {\n> 4 |   expect(1).toBe(2)")).cause).toBe('unsure');
  });
  it('admits that a wrong value can be the app or the test', () => {
    const v = at(fail(MISMATCH));
    expect(v.cause).toBe('unsure');
    expect(v.between).toEqual(['app', 'test']);
  });
  it('blames the app when app code threw', () => {
    expect(at(fail(PYTHON_APP))).toMatchObject({ cause: 'app', why: 'The error was thrown in app code, at shop/cart.py:31', evidence: 'ValueError: no items' });
    expect(at(fail(JAVA_APP))).toMatchObject({ cause: 'app', why: 'The error was thrown in app code, at shop/Cart.java:44' });
  });
  it('blames the app for a 500', () => {
    expect(at(fail('Error: expected 200 "OK", got 500 "Internal Server Error"\n    at Context.<anonymous> (test/orders.js:10:5)')).cause).toBe('app');
  });
  it('blames the test for a name that does not exist', () => {
    expect(at(fail('TypeError: page.getByLable is not a function\n    at /work/tests/login.spec.ts:8:14'))).toMatchObject({ cause: 'test', why: 'The test uses "page.getByLable", which does not exist' });
  });
  it('stays unsure when a value was empty', () => {
    expect(at(fail("TypeError: Cannot read properties of undefined (reading 'id')\n    at /work/tests/login.spec.ts:8:14")).cause).toBe('unsure');
  });
  it('reports a retry that passed as flaky', () => {
    expect(classify({ ...fail(MISMATCH), flaky: true }).cause).toBe('flaky');
  });
});

describe('with the change', () => {
  it('blames an edit at the failing line of the test', () => {
    expect(at(fail(MISMATCH), diff(['src/cart.ts', 5, 'a', 'b'], ['tests/cart.test.ts', 20, 'x', 'y']))).toMatchObject({ cause: 'test', why: 'This change edited the test at tests/cart.test.ts:20' });
  });
  it('counts an edit just above the failing line, and is not sure about one at the top of the file', () => {
    const app: [string, number, string, string] = ['src/cart.ts', 5, 'a', 'b'];
    expect(at(fail(MISMATCH), diff(app, ['tests/cart.test.ts', 12, 'x', 'y'])).cause).toBe('test');
    expect(at(fail(MISMATCH), diff(app, ['tests/cart.test.ts', 3, 'x', 'y'])).cause).toBe('unsure');
  });
  it('ignores an edit to another test further down', () => {
    expect(at(fail(MISMATCH), diff(['src/cart.ts', 5, 'a', 'b'], ['tests/cart.test.ts', 400, 'x', 'y'])).cause).toBe('app');
  });
  it('blames the app when only the app changed', () => {
    const v = at(fail(MISMATCH), diff(['src/cart.ts', 5, 'a', 'b'], ['tests/other.test.ts', 20, 'x', 'y']));
    expect(v.cause).toBe('app');
    expect(v.next).toContain('src/cart.ts');
  });
  it('does not blame a brand new test when the app changed too', () => {
    const d = `${diff(['src/cart.ts', 5, 'a', 'b'])}diff --git a/tests/cart.test.ts b/tests/cart.test.ts\nnew file mode 100644\n--- /dev/null\n+++ b/tests/cart.test.ts\n@@ -0,0 +1,30 @@\n${'+x\n'.repeat(30)}`;
    expect(at(fail(MISMATCH), d)).toMatchObject({ cause: 'unsure', between: ['test', 'app'] });
  });
  it('sees a rename in the app behind a name the test still uses', () => {
    const body = 'TypeError: cart.getTotal is not a function\n    at /work/tests/cart.test.ts:8:14';
    expect(at(fail(body), diff(['src/cart.ts', 5, 'getTotal() {', 'total() {']))).toMatchObject({ cause: 'app', why: expect.stringContaining('"getTotal"') });
  });
  it('still blames the environment first', () => {
    expect(at(fail('Error: connect ECONNREFUSED 127.0.0.1:1'), diff(['src/cart.ts', 5, 'a', 'b'])).cause).toBe('environment');
  });
  it('points at the manifest when a package is missing', () => {
    expect(at(fail("Cannot find module 'zod' from 'a.test.js'"), diff(['package.json', 5, 'a', 'b'])).next).toContain('This change edits package.json');
  });
  it('suspects the time zone when times are whole hours apart', () => {
    const v = at(fail('AssertionError: wrong\nExpected: "2026-03-11T03:00:00Z"\nReceived: "2026-03-11T08:00:00Z"\n ❯ tests/d.test.ts:3:1'), diff(['src/d.ts', 5, 'a', 'b']));
    expect(v.between).toContain('environment');
  });
  it('is not sure when the whole run is stuck', () => {
    expect(classify(fail('Error: locator.click: Test timeout of 30000ms exceeded.\n    at /work/tests/a.spec.ts:3:1'), parseDiff(diff(['src/a.ts', 1, 'a', 'b'])), true)).toMatchObject({ cause: 'unsure', between: ['environment', 'app'] });
  });
});

describe('reading stacks and diffs', () => {
  it.each(['tests/a.ts', 'src/cart.test.ts', 'login.spec.js', 'cypress/e2e/a.cy.js', 'pkg/test_cart.py', 'src/test/java/com/acme/CartTest.java', 'com/acme/LoginIT.java', 'cart_test.go'])('%s is a test', (p) => expect(isTestPath(p)).toBe(true));
  it.each(['src/cart.ts', 'src/latest.ts', 'shop/contest.py', 'com/acme/Cart.java', 'src/attest/key.ts', 'com/acme/Testament.java'])('%s is not a test', (p) => expect(isTestPath(p)).toBe(false));

  it('puts the innermost call first and drops libraries', () => {
    expect(frames(fail(PYTHON_APP)).map((f) => `${f.file}:${f.line}`)).toEqual(['shop/cart.py:31', 'shop/cart.py:31', 'tests/test_cart.py:9']);
    expect(frames(fail(JAVA_APP)).map((f) => f.file)).toEqual(['com/acme/shop/Cart.java', 'com/acme/shop/CartTest.java']);
    expect(frames(fail('Error: x\n    at a (node_modules/x/i.js:1:1)\n    at C:\\repo\\src\\a.ts:4:2\n    at node:internal/x:1:1')).map((f) => f.file)).toEqual(['C:/repo/src/a.ts']);
  });
  it('reads ranges, new files and lines that look like headers', () => {
    const [a, b] = parseDiff('diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -3,2 +3 @@\n--- a/fake.ts\n-old\n+++ b/fake.ts\ndiff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1,2 @@\n+a\n+b\n');
    expect(a).toMatchObject({ file: 'x.ts', isNew: false, hunks: [{ from: 3, to: 3, removed: 2, added: 1 }] });
    expect(b).toMatchObject({ file: 'n.ts', isNew: true, hunks: [{ from: 1, to: 2 }] });
  });
  it('matches a Java class to its file, and not a similar name', () => {
    const c = parseDiff(diff(['src/main/java/com/acme/shop/Cart.java', 1, 'a', 'b'], ['src/ShoppingCart.ts', 1, 'a', 'b']));
    expect(changeFor(c, 'com/acme/shop/Cart.java')?.file).toContain('Cart.java');
    expect(changeFor(c, '/work/src/Cart.ts')).toBeUndefined();
  });
  it('gives the same shape to the same problem', () => {
    expect(shape("Timeout 3000ms waiting for '#btn-12' at http://a/1")).toBe(shape("Timeout 500ms waiting for '#row-9' at http://b/2"));
  });
});
