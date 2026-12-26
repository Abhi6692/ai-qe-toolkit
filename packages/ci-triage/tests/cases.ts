import type { Failure } from '../src/junit.js';
export const fail = (body: string, message = '', type = ''): Failure => ({ suite: 's', name: 't', where: 'w', type, message, body, flaky: false });
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const xml = (...cases: string[]): string => `<?xml version="1.0"?><testsuites><testsuite name="shop">${cases.join('')}</testsuite></testsuites>`;
export const tc = (name: string, body?: string, message = ''): string => `<testcase name="${name}" classname="c">${body === undefined ? '' : `<failure message="${esc(message)}">${esc(body)}</failure>`}</testcase>`;
/** A diff with one replaced line in each file. */
export const diff = (...edits: [file: string, line: number, before: string, after: string][]): string => edits.map(([f, n, a, b]) => `diff --git a/${f} b/${f}\nindex 1..2 100644\n--- a/${f}\n+++ b/${f}\n@@ -${n} +${n} @@\n-${a}\n+${b}\n`).join('');

export const MISMATCH = `AssertionError: expected 240 to be 225

Expected: 225
Received: 240

 ❯ tests/cart.test.ts:20:15`;
export const PYTHON_APP = `self = <tests.test_cart.TestCart>

    def test_total(self):
>       total(None)

tests/test_cart.py:9: 
_ _ _ _
shop/cart.py:31: in total
    return items.sum
E   ValueError: no items

shop/cart.py:31: ValueError`;
export const JAVA_APP = `java.lang.IllegalStateException: closed
	at com.acme.shop.Cart.add(Cart.java:44)
	at com.acme.shop.CartTest.adds(CartTest.java:12)
	at java.base/java.lang.reflect.Method.invoke(Method.java:580)
	at org.junit.runners.ParentRunner.run(ParentRunner.java:413)`;
