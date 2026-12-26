import { strToU8, zipSync } from 'fflate';

type Json = Record<string, unknown>;
export interface Parts { actions?: Json[]; error?: string; errorAt?: number; runner?: Json[]; network?: Json[]; browser?: Json[]; files?: Record<string, string> }

const lines = (items: Json[]): Uint8Array => strToU8(items.map((x) => JSON.stringify(x)).join('\n'));

/** Builds a small trace in the shape Playwright writes. */
export function traceZip({ actions = [], error, errorAt = 1000, runner = [], network = [], browser = [], files = {} }: Parts): Uint8Array {
  const context = { type: 'context-options', origin: 'library', browserName: 'chromium', platform: 'linux', wallTime: 1798295053000, playwrightVersion: '1.66.1', title: 'shop.spec.ts:3 › pays for an order', options: { baseURL: 'https://shop.test', viewport: { width: 1280, height: 720 } } };
  return zipSync({
    '1-trace.trace': lines([context, ...actions.map((a, i) => ({ type: 'before', callId: `c${i}`, startTime: 100 + i * 100, class: 'Frame', ...a })), ...browser]),
    '1-trace.network': lines(network.map((snapshot) => ({ type: 'resource-snapshot', snapshot }))),
    'test.trace': lines([
      { type: 'context-options', origin: 'testRunner', platform: 'linux' },
      ...runner,
      ...(error ? [
        { type: 'before', callId: 'e', startTime: errorAt, method: 'expect', stack: [{ file: '/home/me/shop/tests/shop.spec.ts', line: 9 }] },
        { type: 'after', callId: 'e', endTime: errorAt + 50, error: { message: error } },
      ] : []),
    ]),
    ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])),
  });
}

export const click = (name: string): Json => ({ method: 'click', params: { selector: `internal:role=button[name="${name}"i]` } });
export const fill = (label: string, value: string): Json => ({ method: 'fill', params: { selector: `internal:label="${label}"i`, value } });
export const check = (selector: string): Json => ({ method: 'expect', params: { selector } });
export const call = (time: number, method: string, url: string, status: number, sent = '', received = '', headers: string[] = []): Json => ({
  _monotonicTime: time, _resourceType: 'fetch',
  request: { method, url, headers: headers.map((name) => ({ name, value: 'Bearer real-token-value' })), postData: { mimeType: 'application/json', text: sent } },
  response: { status, content: { mimeType: 'application/json', text: received } },
});
