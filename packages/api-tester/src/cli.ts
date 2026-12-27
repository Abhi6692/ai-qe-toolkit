#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { toJUnit, toMarkdown, toText } from './report.js';
import { loadSpec } from './spec.js';
import { Tester } from './tester.js';

const HELP = `api-tester: test a running API against its OpenAPI spec

Usage
  api-tester <openapi.yaml | url> --url <where the API runs> [options]

Options
  --url <address>        For example http://localhost:3000. A prefix such as /v1 is taken from the spec if you leave it out
  --auth <value>         The Authorization header, for example "Bearer abc" (or set API_AUTH)
  --header <k: v>        Another header to send, for example "X-Api-Key: abc". Can be repeated
  --param <name=value>   A value to use, for example orderId=42. Can be repeated
  --allow-changes        Also create, change and delete on an address that is not local
  --throwaway            None of the data matters: change and delete anything, not only what this run created
  --only <text>          Only operations that contain this, for example "POST /orders". Can be repeated
  --max-per-operation n  Stop after this many tests for one operation (default 200)
  --timeout <seconds>    Wait this long for an answer (default 10)
  --format <name>        text (default) or json
  --out <dir>            Also write report.md, junit.xml and findings.json
  --fail-on <level>      Exit with 1 on a bug of this level or worse: critical, high, medium, low (default: never)
  -h, --help             Show this help

Local addresses may be written to. It deletes and changes only what it created itself, unless you add --throwaway.
Exit codes: 0 fine, 1 --fail-on found something, 2 something went wrong
`;
const LEVELS = ['critical', 'high', 'medium', 'low'];

async function main(): Promise<number> {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' }, auth: { type: 'string' }, header: { type: 'string', multiple: true, default: [] }, param: { type: 'string', multiple: true, default: [] },
      'allow-changes': { type: 'boolean' }, throwaway: { type: 'boolean' }, only: { type: 'string', multiple: true, default: [] }, 'max-per-operation': { type: 'string', default: '200' }, timeout: { type: 'string', default: '10' },
      format: { type: 'string', default: 'text' }, out: { type: 'string' }, 'fail-on': { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help || !positionals[0]) { process.stdout.write(HELP); return o.help ? 0 : 2; }
  if (!o.url) throw new Error('Where does the API run? Add --url, for example --url http://localhost:3000');
  let url: URL;
  try { url = new URL(o.url); if (!/^https?:$/.test(url.protocol)) throw new Error(); } catch { throw new Error(`--url must start with http:// or https://, got "${o.url}"`); }
  if (!['text', 'json'].includes(o.format)) throw new Error('--format must be text or json');
  if (o['fail-on'] && !LEVELS.includes(o['fail-on'])) throw new Error(`--fail-on must be one of ${LEVELS.join(', ')}`);
  const number = (name: 'max-per-operation' | 'timeout'): number => { const n = Number(o[name]); if (!(n > 0)) throw new Error(`--${name} must be a number above 0`); return n; };
  const split = (list: string[], by: RegExp, name: string): Record<string, string> => Object.fromEntries(list.map((x) => { const m = x.match(by); if (!m) throw new Error(`--${name} "${x}" is not in the right form. See --help`); return [m[1]!.trim(), m[2]!.trim()]; }));

  const spec = await loadSpec(positionals[0], (p) => { try { return readFileSync(p, 'utf8'); } catch { throw new Error(`Could not read ${p}`); } });
  if (o.only.length) { const keep = spec.ops.filter((op) => o.only.some((t) => `${op.method} ${op.path}`.toLowerCase().includes(t.toLowerCase()))); if (!keep.length) throw new Error(`No operation contains ${o.only.map((t) => `"${t}"`).join(' or ')}`); spec.focus = new Set(keep); }
  let baseUrl = o.url.replace(/\/+$/, '');
  await fetch(baseUrl, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).catch((e: Error) => { throw new Error(`Nothing answers at ${baseUrl}: ${(e.cause as Error)?.message || (e.cause as { code?: string })?.code || e.message}`); });
  // Which prefix from the spec does this API really use? A path that exists is one that does not answer 404.
  const probe = spec.ops.find((op) => op.method === 'GET' && !op.path.includes('{')) ?? spec.ops[0]!;
  const exists = async (base: string): Promise<boolean> => { const r = await fetch(base + probe.path.replace(/\{[^}]+\}/g, '1'), { method: probe.method === 'GET' ? 'GET' : 'OPTIONS', redirect: 'manual', signal: AbortSignal.timeout(10_000) }).catch(() => undefined); await r?.body?.cancel(); return r !== undefined && r.status !== 404; };
  if (url.pathname === '/' && spec.prefixes.some(Boolean)) for (const p of [...spec.prefixes, '']) if (await exists(baseUrl + p)) { baseUrl += p; break; }
  const local = /^(localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0|.+\.(localhost|test))$/i.test(url.hostname);
  const auth = o.auth ?? process.env.API_AUTH;
  const tester = new Tester(spec, {
    baseUrl, ...(auth && { auth }), headers: Object.fromEntries(Object.entries(split(o.header, /^([^:]+):(.*)$/, 'header')).map(([k, v]) => [k.toLowerCase(), v])), given: split(o.param, /^([^=]+)=(.*)$/, 'param'),
    allowChanges: local || o['allow-changes'] === true, throwaway: o.throwaway === true, maxPerOp: number('max-per-operation'), timeoutMs: number('timeout') * 1000,
  });
  const result = await tester.run((op) => { if (process.stderr.isTTY) process.stderr.write(`\r\x1b[K${op}`); });
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
  const ops = [...(spec.focus ?? spec.ops)].map((x) => `${x.method} ${x.path}`);
  process.stdout.write(o.format === 'json' ? `${JSON.stringify({ title: spec.title, operations: ops.length, ...result }, null, 2)}\n` : toText(spec.title, result, ops.length));
  if (o.out) {
    mkdirSync(o.out, { recursive: true });
    for (const [name, body] of [['report.md', toMarkdown(spec.title, result, ops.length)], ['junit.xml', toJUnit(spec.title, result, ops)], ['findings.json', `${JSON.stringify(result, null, 2)}\n`]] as const) writeFileSync(join(o.out, name), body);
    if (o.format === 'text') process.stdout.write(`Wrote ${join(o.out, 'report.md')}, junit.xml and findings.json\n`);
  }
  if (!o['fail-on']) return 0;
  const worst = LEVELS.indexOf(o['fail-on']);
  return result.findings.some((f) => f.kind === 'bug' && LEVELS.indexOf(f.level) <= worst) ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }, (e: Error) => { process.stderr.write(`api-tester: ${e.message}\n`); process.exitCode = 2; });
