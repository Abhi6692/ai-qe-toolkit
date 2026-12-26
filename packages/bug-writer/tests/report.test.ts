import { describe, expect, it } from 'vitest';
import { buildReport, toMarkdown } from '../src/report.js';
import { readTrace } from '../src/trace.js';
import { call, check, click, fill, traceZip, type Parts } from './fixtures.js';

const report = (parts: Parts) => buildReport(readTrace(traceZip(parts)));
const open = { method: 'goto', params: { url: '/cart' } };
const mismatch = (want: string, got: string, matcher = 'toHaveText'): string => `Error: expect(locator).${matcher}(expected) failed\n\nLocator: x\nExpected: ${want}\nReceived: ${got}\nTimeout: 2000ms\n\nCall log:\n  - waiting`;

describe('what the report says', () => {
  it('describes a wrong value with steps, expected and actual', () => {
    const r = report({ actions: [open, fill('Coupon', 'SAVE10'), click('Apply'), check('internal:testid=[data-testid="total"s]')], error: mismatch('"₹225"', '"₹240"') });
    expect(r.title).toBe('The "total" element shows "₹240" instead of "₹225" after clicking the "Apply" button');
    expect(r.steps).toEqual(['Open https://shop.test/cart', 'Enter "SAVE10" in the "Coupon" field', 'Click the "Apply" button']);
    expect(r.expected).toBe('The "total" element shows "₹225".');
    expect(r.actual).toBe('The "total" element shows "₹240".');
    expect(r.environment).toContainEqual(['Test', 'tests/shop.spec.ts:9']);
  });

  it('leads with a server error from the last step', () => {
    const r = report({ actions: [open, click('Pay'), check('internal:role=status')], error: mismatch('"Paid"', '""'), network: [call(250, 'POST', 'https://shop.test/api/pay?x=1', 500, '{"qty":1}', '{"error":"boom"}', ['Authorization'])] });
    expect(r.title).toBe('POST /api/pay returns 500 after clicking the "Pay" button');
    expect(r.actual).toBe('The status message stays empty. POST /api/pay?x=1 returned 500.');
    expect(r.requests[0]!.curl).toBe("curl -i -X POST 'https://shop.test/api/pay?x=1' \\\n  -H 'authorization: <your token>' \\\n  -H 'content-type: application/json' \\\n  -d '{\"qty\":1}'");
  });

  it('leads with a script error from the last step', () => {
    const r = report({ actions: [open, click('Save')], error: mismatch('"Saved"', '""'), browser: [{ type: 'event', method: 'pageError', time: 260, params: { error: { error: { name: 'ReferenceError', message: 'cart is not defined', stack: 'at https://shop.test/app.js:5:2)' } } } }] });
    expect(r.title).toBe('"ReferenceError: cart is not defined" after clicking the "Save" button');
    expect(r.errors).toEqual(['ReferenceError: cart is not defined (https://shop.test/app.js:5:2)']);
  });

  it('does not blame a failed call from an earlier step', () => {
    const r = report({ actions: [open, click('Pay')], error: mismatch('"a"', '"b"'), network: [call(120, 'GET', 'https://shop.test/api/banner', 500)] });
    expect(r.title).not.toContain('banner');
    expect(r.requests.map((q) => q.summary)).toEqual(['GET /api/banner → 500']);
  });

  it('stops the steps at the failure', () => {
    const r = report({ actions: [open, click('Pay'), click('Clean up')], error: mismatch('"a"', '"b"'), errorAt: 210 });
    expect(r.steps.at(-1)).toBe('Click the "Pay" button');
  });

  it.each([
    ['TimeoutError: locator.click: Timeout 1200ms exceeded.\nCall log:\n  - waiting for x\n  - <div> intercepts pointer events', 'Something else covers it.', undefined],
    ['TimeoutError: locator.click: Timeout 1200ms exceeded.\nCall log:\n  - waiting for x', 'It never appears.', /change its wording/],
    ['Error: locator.click: Error: strict mode violation: x resolved to 2 elements', 'More than one element matches.', /problem in the test/],
  ])('explains a step that could not be done: %#', (error, reason, caution) => {
    const r = report({ actions: [open, click('Login'), click('Pay')], error });
    expect(r.title).toBe('Cannot use the "Pay" button after clicking the "Login" button');
    expect(r.actual).toContain(reason);
    if (caution) expect(r.caution).toMatch(caution);
    else expect(r.caution).toBeUndefined();
  });

  it('does not blame the last step when the whole test runs out of time', () => {
    const r = report({ actions: [open, click('Pay')], error: 'Error: page.waitForTimeout: Test timeout of 1500ms exceeded.' });
    expect(r.title).toBe('Test ran out of time after clicking the "Pay" button');
    expect(r.caution).toMatch(/may not be the cause/);
  });

  it.each([
    ['toHaveCount', '3', '1', 'The list item appears once instead of 3 on /cart'],
    ['not.toHaveText', 'not "Hi"', '"Hi"', 'The list item should not show "Hi" on /cart'],
  ])('words %s naturally', (matcher, want, got, title) => {
    expect(report({ actions: [open, check('internal:role=listitem')], error: mismatch(want, got, matcher) }).title).toBe(title);
  });

  it('shows the message itself when it cannot be put into words', () => {
    const r = report({ actions: [open], error: 'Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  - 1\n+ Received  + 1\n\n-   "a": 2,\n+   "a": 1,' });
    expect(r.title).toBe('A checked value is wrong on /cart');
    expect(toMarkdown(r)).toContain('+   "a": 1,\n```');
  });

  it('works for a trace recorded by hand, with no failed check', () => {
    const r = report({ actions: [open, click('Pay')] });
    expect(r.steps).toHaveLength(2);
    expect(r.caution).toMatch(/no failed check/);
    expect(toMarkdown(r)).toContain('## Expected\n\n_Fill this in._');
  });

  it('counts further failures instead of hiding them', () => {
    const r = report({ actions: [open], error: mismatch('"a"', '"b"'), runner: [{ type: 'before', callId: 'z', startTime: 1500, method: 'expect' }, { type: 'after', callId: 'z', endTime: 1600, error: { message: 'Error: second' } }] });
    expect(r.moreFailures).toBe(1);
  });
});

describe('secrets', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9P';
  const parts: Parts = {
    actions: [
      { method: 'goto', params: { url: '/cart?token=URLSECRET1&page=2' } },
      fill('Password', 'typed-secret-2'), fill('Card number', '4111 1111 1111 1111'), fill('OTP', '482913'), fill('Notes', 'my key is sk-live-abcdefghijklmnop1234'), fill('Pincode', '411001'), click('Pay'),
    ],
    error: mismatch('"Paid"', '"typed-secret-2 rejected"'),
    network: [call(750, 'POST', 'https://user:urlpass3@shop.test/api/pay?api_key=QUERYSECRET4', 500, '{"password":"typed-secret-2","card":{"cvv":"9871"},"qty":3}', `{"accessToken":"RESPONSESECRET5","echo":"RESPONSESECRET5","jwt":"${jwt}"}`, ['Cookie', 'X-Api-Key'])],
  };
  const text = toMarkdown(report(parts)) + JSON.stringify(report(parts));

  it.each(['URLSECRET1', 'typed-secret-2', '4111', '482913', 'sk-live', 'urlpass3', 'QUERYSECRET4', '9871', 'RESPONSESECRET5', jwt, 'real-token-value'])('never prints %s', (secret) => {
    expect(text).not.toContain(secret);
  });

  it('keeps what a developer needs', () => {
    expect(text).toContain('Enter "411001" in the "Pincode" field');
    expect(text).toContain('page=2');
    expect(text).toContain('"qty":3');
  });
});
