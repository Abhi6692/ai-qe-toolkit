import { type IncomingMessage, type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Spec } from '../src/spec.js';
import { type Options, type Result, Tester } from '../src/tester.js';

export type Handler = (r: { method: string; path: string; query: URLSearchParams; headers: IncomingMessage['headers']; body: unknown; raw: string }) => { status: number; body?: unknown; type?: string } | undefined;
export const servers: Server[] = [];
export async function serve(handler: Handler): Promise<string> {
  const s = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const u = new URL(req.url!, 'http://x'); let body: unknown; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
    const a = handler({ method: req.method!, path: decodeURIComponent(u.pathname), query: u.searchParams, headers: req.headers, body, raw }) ?? { status: 404, body: { error: 'nothing here' } };
    res.writeHead(a.status, a.body === undefined ? {} : { 'content-type': a.type ?? 'application/json' }); res.end(a.body === undefined ? undefined : typeof a.body === 'string' ? a.body : JSON.stringify(a.body));
  });
  servers.push(s);
  await new Promise<void>((ok) => { s.listen(0, '127.0.0.1', ok); });
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
export const json = (schema: unknown) => ({ description: '', content: { 'application/json': { schema } } });
export const doc = (paths: unknown, components: unknown = {}, more: object = {}) => ({ openapi: '3.0.3', info: { title: 'Shop' }, paths, components, ...more });
export async function test(d: unknown, handler: Handler, o: Partial<Options> = {}): Promise<Result & { seen: string[] }> {
  const seen: string[] = [];
  const baseUrl = await serve((r) => { seen.push(`${r.method} ${r.path}${r.query.size ? `?${r.query}` : ''} ${r.raw}`.trim()); return handler(r); });
  return { ...(await new Tester(new Spec(d), { baseUrl, headers: {}, given: {}, allowChanges: true, throwaway: false, maxPerOp: 200, timeoutMs: 1500, ...o }).run()), seen };
}
