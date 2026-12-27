import type { Json, Op, Param } from './spec.js';

export interface Req {
  op: Op; path: Record<string, Json>; query: Record<string, Json>; headers: Record<string, Json>; cookies: Record<string, Json>;
  body?: Json; raw?: string; login: 'yours' | 'none' | 'made-up';
}
export interface Res { status: number; type: string; text: string; json?: Json; location?: string; error?: string; ms: number }
export interface Target { baseUrl: string; auth?: string; headers: Record<string, string>; timeoutMs: number }

const text = (v: Json): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function urlOf(t: Target, r: Req): string {
  const path = r.op.path.replace(/\{([^}]+)\}/g, (_, n: string) => encodeURIComponent(Array.isArray(r.path[n]) ? r.path[n].map(text).join(',') : text(r.path[n])));
  const q = new URLSearchParams();
  const at = (n: string): Param | undefined => r.op.params.find((p) => p.in === 'query' && p.name === n);
  for (const [k, v] of Object.entries(r.query)) {
    if (Array.isArray(v)) { if (at(k)?.explode === false) q.append(k, v.map(text).join(',')); else for (const x of v) q.append(k, text(x)); }
    else if (typeof v === 'object' && v !== null) for (const [a, b] of Object.entries(v)) q.append(a, text(b));
    else q.append(k, text(v));
  }
  return `${t.baseUrl}${path}${q.size ? `?${q.toString().replace(/\+/g, '%20')}` : ''}`;
}

function headersOf(t: Target, r: Req): Record<string, string> {
  const h: Record<string, string> = { accept: 'application/json, */*;q=0.5', ...t.headers };
  if (t.auth) h.authorization = t.auth;
  for (const [k, v] of Object.entries(r.headers)) h[k.toLowerCase()] = Array.isArray(v) ? v.map(text).join(',') : text(v);
  const cookies = Object.entries(r.cookies).map(([k, v]) => `${k}=${encodeURIComponent(text(v))}`);
  if (cookies.length) h.cookie = [h.cookie, ...cookies].filter(Boolean).join('; ');
  if (r.login !== 'yours') {
    for (const k of ['authorization', ...r.op.logins.filter((l) => l.place === 'header').map((l) => l.header.toLowerCase())]) for (const x of Object.keys(h)) if (x.toLowerCase() === k) delete h[x];
    if (r.op.logins.some((l) => l.place === 'cookie')) delete h.cookie;
    if (r.login === 'made-up') for (const l of r.op.logins) if (l.place === 'header') h[l.header.toLowerCase()] = l.header === 'Authorization' ? `${/^basic /i.test(t.auth ?? '') ? 'Basic' : 'Bearer'} bWFkZTp1cA==` : 'made-up';
  }
  return h;
}

function form(body: Json): [string, string][] {
  return Object.entries<Json>(body ?? {}).flatMap(([k, v]): [string, string][] => (Array.isArray(v) ? v.map((x): [string, string] => [k, text(x)]) : [[k, text(v)]]));
}
/** Fields that are files in an upload. */
const files = (op: Op, name: string, isFile: (op: Op, name: string) => boolean): boolean => op.body?.kind === 'multipart' && isFile(op, name);

export async function send(t: Target, r: Req, isFile: (op: Op, name: string) => boolean): Promise<Res> {
  const headers = headersOf(t, r);
  let body: string | FormData | URLSearchParams | undefined;
  if (r.raw !== undefined) { body = r.raw; headers['content-type'] = r.op.body?.mime ?? 'application/json'; }
  else if (r.body !== undefined && r.op.body) {
    if (r.op.body.kind === 'json') { body = JSON.stringify(r.body); headers['content-type'] = r.op.body.mime; }
    else if (r.op.body.kind === 'form') body = new URLSearchParams(form(r.body));
    else { const f = new FormData(); for (const [k, v] of form(r.body)) { if (files(r.op, k, isFile)) f.append(k, new Blob([v], { type: 'text/plain' }), 'test.txt'); else f.append(k, v); } body = f; }
  }
  const started = performance.now();
  const ms = (): number => Math.round(performance.now() - started);
  try {
    const res = await fetch(urlOf(t, r), { method: r.op.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(t.timeoutMs) });
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    let out = '';
    // A live stream never ends, so it is not read.
    if (type === 'text/event-stream') await res.body?.cancel(); else out = (await res.text()).slice(0, 2_000_000);
    let json: Json;
    if (/[/+]json$/.test(type)) try { json = JSON.parse(out); } catch { /* reported as a format problem */ }
    return { status: res.status, type, text: out, ms: ms(), ...(json !== undefined && { json }), ...(res.headers.get('location') && { location: res.headers.get('location')! }) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    return { status: 0, type: '', text: '', ms: ms(), error: err.name === 'TimeoutError' ? `no answer within ${t.timeoutMs / 1000} seconds` : (err.cause?.code ?? err.cause?.message ?? err.message) };
  }
}

const q = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;
export function curl(t: Target, r: Req): string {
  const parts = [`curl -i -X ${r.op.method} ${q(urlOf(t, r))}`];
  for (const [k, v] of Object.entries(headersOf(t, r))) {
    if (k === 'accept') continue;
    const secret = r.login === 'yours' && (k === 'authorization' || k in t.headers || r.op.logins.some((l) => l.header.toLowerCase() === k));
    parts.push(`-H ${q(`${k}: ${secret ? '<yours>' : v}`)}`);
  }
  if (r.raw !== undefined) parts.push(`-H ${q(`content-type: ${r.op.body?.mime}`)} -d ${q(r.raw)}`);
  else if (r.body !== undefined && r.op.body) {
    const long = (s: string): string => (s.length > 1500 ? `${s.slice(0, 1500)}...` : s);
    if (r.op.body.kind === 'json') parts.push(`-H ${q(`content-type: ${r.op.body.mime}`)} -d ${q(long(JSON.stringify(r.body)))}`);
    else for (const [k, v] of form(r.body)) parts.push(`${r.op.body.kind === 'form' ? '--data-urlencode' : '-F'} ${q(long(`${k}=${v}`))}`);
  }
  return parts.join(' \\\n  ');
}
