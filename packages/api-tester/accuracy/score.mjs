/**
 * How many planted bugs does the tester find?
 *   node score.mjs                                        the demo API in this repo
 *   node score.mjs openapi.json --url http://localhost:3000 [--auth "Bearer x"] [--each 4]    a test copy of your own API
 * It changes and deletes data, so never point it at an API that matters.
 */
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { createApi, LOGIN } from '../../../examples/orders-api/server.mjs';
import { pick, plan, plant } from './plant.mjs';

const { values: o, positionals: [file] } = parseArgs({ allowPositionals: true, options: { url: { type: 'string' }, auth: { type: 'string' }, each: { type: 'string' }, check: { type: 'boolean' } } });
if (file && !o.url) { console.error('Add --url with the address of a test copy of the API'); process.exit(2); }
const path = (p) => fileURLToPath(new URL(p, import.meta.url));

let demo, { url: target, auth } = o;
if (!file) {
  demo = createApi({ fixed: true }).listen(0, '127.0.0.1');
  await once(demo, 'listening');
  target = `http://127.0.0.1:${demo.address().port}`; auth = LOGIN;
}
const doc = parse(readFileSync(file ?? path('../../../examples/orders-api/openapi.yaml'), 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'plant-')), spec = join(dir, 'spec.json');
writeFileSync(spec, JSON.stringify(doc));

const test = (url) => new Promise((ok, no) => {
  execFile(process.execPath, [path('../dist/cli.mjs'), spec, '--url', url, ...(auth ? ['--auth', auth] : []), '--throwaway', '--format', 'json'], { maxBuffer: 1 << 28 }, (e, out, err) => (out ? ok(JSON.parse(out)) : no(new Error(err || e.message))));
});
const SAYS = { crash: /crashes/, login: /login/, 'in the answer': /format/, 'off by one': /refuses/, 'unknown id': /does not exist/ };
/** Found means: a bug that is not there on the unbroken API, on this operation, that describes this fault. */
function found(result, bug, before) {
  const says = Object.entries(SAYS).find(([k]) => bug.type.includes(k))?.[1] ?? /accept|does not check/;
  return result.findings.some((f) => {
    const text = [f.title, ...f.also].join('\n');
    return f.kind === 'bug' && !before.has(f.title) && text.includes(`${bug.op} `) && says.test(text) && (!bug.where || says === SAYS.crash || text.includes(bug.field) || /does not check/.test(text));
  });
}

try {
  const clean = [await test(target), await test(target)], before = new Set(clean.flatMap((r) => r.findings.map((f) => f.title)));
  console.log(`Without planted bugs: ${clean[0].findings.filter((f) => f.kind === 'bug').length} bugs reported\n`);
  const bugs = pick(plan(doc).filter((b) => b.type !== 'no login check' || auth), o.each ? Number(o.each) : Infinity), score = new Map(), missed = [];
  for (const bug of bugs) {
    const proxy = await plant(doc, target, bug, auth && `authorization: ${auth}`);
    const hit = found(await test(proxy.url), bug, before);
    proxy.stop();
    const s = score.get(bug.type) ?? { planted: 0, found: 0 };
    s.planted++; if (hit) s.found++; else missed.push(`${bug.type}: ${bug.op} ${bug.field ?? ''}`);
    score.set(bug.type, s);
  }
  for (const [type, s] of score) console.log(`${type.padEnd(32)} ${s.found} of ${s.planted}`);
  console.log(`\nFound ${bugs.length - missed.length} of ${bugs.length} planted bugs`);
  if (missed.length) console.log(`Missed:\n${missed.map((m) => `  ${m}`).join('\n')}`);
  if (o.check && (missed.length || before.size)) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
  demo?.close(); demo?.closeAllConnections();
}
