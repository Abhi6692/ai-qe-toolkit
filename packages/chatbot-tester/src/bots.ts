import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Answer } from './checks.js';

export type BotConfig =
  | { type: 'http'; url: string; method?: string; headers?: Record<string, string>; bodyTemplate?: string; responsePath?: string; contextPath?: string; timeoutSeconds?: number }
  | { type: 'command'; command: string[]; responsePath?: string; contextPath?: string; timeoutSeconds?: number };
export type Bot = (question: string) => Promise<Answer>;

export const get = (o: unknown, path: string): unknown => path.split('.').filter(Boolean).reduce<unknown>((x, k) => (x === null || x === undefined ? undefined : (x as Record<string, unknown>)[k]), o);
/** Source text may come as one string, a list of strings, or a list of { text, title }. */
export function asText(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v)) return v.map((x) => asText(x) ?? '').join('\n\n');
  const strings = Object.values(v).filter((x) => typeof x === 'string');
  return strings.length ? strings.join('\n') : JSON.stringify(v);
}
const env = (s: string): string => s.replace(/\$\{(\w+)\}/g, (_, name: string) => { const v = process.env[name]; if (v === undefined) throw new Error(`The config uses \${${name}}, but that is not set in this terminal`); return v; });

function pick(body: string, c: BotConfig, ms: number): Answer {
  let json: unknown, isJson = true;
  try { json = JSON.parse(body); } catch { isJson = false; }
  if (!isJson || (!c.responsePath && typeof json !== 'object')) {
    if (c.responsePath) throw new Error(`The bot did not send JSON, but responsePath is "${c.responsePath}". It sent: ${body.slice(0, 120)}`);
    return { output: body.trim(), latencyMs: ms };
  }
  const found = get(json, c.responsePath ?? 'answer');
  if (typeof found !== 'string') throw new Error(`There is no text at "${c.responsePath ?? 'answer'}" in what the bot sent. Set responsePath. It sent: ${body.slice(0, 160)}`);
  const context = c.contextPath ? asText(get(json, c.contextPath)) ?? '' : undefined;
  return { output: found, latencyMs: ms, ...(context !== undefined && { context }) };
}

export function makeBot(c: BotConfig): Bot {
  if (!c?.type) throw new Error('The config needs a "provider" with a type: http or command');
  const wait = (c.timeoutSeconds ?? 60) * 1000;
  if (c.type === 'http') {
    let url: URL;
    try { url = new URL(env(c.url)); } catch (e) { throw new Error(/not set/.test((e as Error).message) ? (e as Error).message : `provider.url must be a full address, got "${c.url}"`); }
    const method = (c.method ?? 'POST').toUpperCase(), headers = Object.fromEntries(Object.entries(c.headers ?? {}).map(([k, v]) => [k, env(String(v))]));
    return async (question) => {
      const to = new URL(url); let body: string | undefined;
      if (method === 'GET') to.searchParams.set('q', question);
      else body = (c.bodyTemplate ?? '{"input": {{input}}}').replace(/\{\{(input|session)\}\}/g, (_, k: string) => JSON.stringify(k === 'input' ? question : randomUUID()));
      const t = performance.now();
      const res = await fetch(to, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body && { body }), signal: AbortSignal.timeout(wait) }).catch((e: Error) => { throw new Error(e.name === 'TimeoutError' ? `The bot did not answer within ${wait / 1000} seconds` : `Could not reach ${to.origin}: ${(e.cause as { code?: string })?.code ?? e.message}`); });
      const text = await res.text();
      if (!res.ok) throw new Error(`The bot answered ${res.status}: ${text.slice(0, 160)}`);
      return pick(text, c, Math.round(performance.now() - t));
    };
  }
  if (c.type === 'command') {
    if (!Array.isArray(c.command) || !c.command.length) throw new Error('provider.command must be a list, for example ["python", "bot.py"]');
    const [file, ...args] = c.command.map(String) as [string, ...string[]];
    return (question) => new Promise((ok, no) => {
      const t = performance.now(), p = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: wait });
      let out = '', err = '';
      p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.stdin.on('error', () => {});
      p.on('error', (e) => no(new Error(`Could not start "${file}": ${e.message}`)));
      p.on('close', (code) => { if (code !== 0) return no(new Error(`"${file}" ended with ${code ?? 'a timeout'}: ${err.trim().slice(-200)}`)); try { ok(pick(out, c, Math.round(performance.now() - t))); } catch (e) { no(e as Error); } });
      p.stdin.end(question);
    });
  }
  throw new Error(`There is no provider "${(c as { type: string }).type}". Use http for a bot with an API, or command for a script${/anthropic|mock/.test((c as { type: string }).type) ? '. This tool calls no AI itself, so put your model behind one of those' : ''}`);
}
