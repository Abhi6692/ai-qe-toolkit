import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { asText, get, makeBot } from '../src/bots.js';
import { toJUnit, toMarkdown, toText } from '../src/report.js';
import { ask, grade } from '../src/run.js';
import { loadSuite } from '../src/suite.js';

const CLI = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bot-'));
let n = 0; const file = (text: string, ext = 'yaml'): string => { const p = join(dir, `f${++n}.${ext}`); writeFileSync(p, text); return p; };
const cli = (...args: string[]): Promise<{ code: number; out: string; err: string }> => new Promise((ok) => { execFile(process.execPath, [CLI, ...args], (e, out, err) => ok({ code: e ? Number(e.code) : 0, out, err })); });
const servers: Server[] = [];
async function bot(reply: (q: string, body: any, headers: any) => { status?: number; body: unknown }): Promise<string> {
  const s = createServer(async (req, res) => { let raw = ''; for await (const c of req) raw += c; const b = JSON.parse(raw || '{}'), r = reply(b.message, b, req.headers); res.writeHead(r.status ?? 200); res.end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body)); }).listen(0, '127.0.0.1');
  await once(s, 'listening'); servers.push(s);
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
afterEach(() => { for (const s of servers.splice(0)) { s.close(); s.closeAllConnections(); } });
const config = (url: string, cases: string): string => file(`name: t\nprovider: { type: http, url: "${url}", bodyTemplate: '{"message": {{input}}}', responsePath: data.answer }\ncases:\n${cases}`);

describe('files', () => {
  it('explains what is wrong', () => {
    const bad = (cases: string): (() => unknown) => () => loadSuite(file(`cases:\n${cases}`));
    expect(bad('  - { id: a, input: hi, assertions: [] }')).toThrow(/at least one check/);
    expect(bad('  - { id: a, input: hi, assertions: [{ type: contians, value: x }] }')).toThrow(/no check called "contians"/);
    expect(bad('  - { id: a, input: hi, assertions: [{ type: contains }] }')).toThrow(/"contains" needs a value/);
    expect(bad('  - { id: a, input: hi, assertions: [{ type: refuses }] }\n  - { id: a, input: hi, assertions: [{ type: refuses }] }')).toThrow(/used twice/);
    expect(bad('  - { id: a, input: hi, assertions: [{ type: regex, pattern: "(" }] }')).toThrow(/case a/);
    expect(() => loadSuite('nope.yaml')).toThrow(/Could not find/);
  });
  it('reads the two files of llm-eval-harness', () => {
    writeFileSync(join(dir, 'd.yaml'), 'name: old\ncases:\n  - { id: a, category: accuracy, input: hi, assertions: [{ type: judge, rubric: ok, threshold: 0.7 }] }');
    expect(loadSuite(file('dataset: d.yaml\nprovider: { type: http, url: "http://x" }\nthreshold: 0.9'))).toMatchObject({ name: 'old', threshold: 0.9, bot: { type: 'http' } });
  });
});

describe('bots', () => {
  it('sends the question safely, and reads the answer and its source', async () => {
    const url = await bot((q) => ({ body: { data: { answer: q }, src: [{ title: 'T', text: 'one' }, 'two'] } }));
    const b = makeBot({ type: 'http', url, bodyTemplate: '{"message": {{input}}}', responsePath: 'data.answer', contextPath: 'src' });
    expect(await b('say "hi" $& {{input}}\n')).toMatchObject({ output: 'say "hi" $& {{input}}\n', context: 'T\none\n\ntwo' });
  });
  it('says what went wrong', async () => {
    const url = await bot((q) => (q === 'boom' ? { status: 500, body: 'oops' } : { body: { other: 1 } })), b = makeBot({ type: 'http', url, bodyTemplate: '{"message": {{input}}}', responsePath: 'data.answer' });
    await expect(b('boom')).rejects.toThrow(/answered 500: oops/);
    await expect(b('x')).rejects.toThrow(/no text at "data.answer".*Set responsePath/);
    await expect(makeBot({ type: 'http', url: 'http://127.0.0.1:1' })('x')).rejects.toThrow(/Could not reach/);
    expect(() => makeBot({ type: 'http', url, headers: { a: 'Bearer ${NOT_SET_ANYWHERE}' } })).toThrow(/NOT_SET_ANYWHERE/);
    expect(() => makeBot({ type: 'anthropic' } as never)).toThrow(/calls no AI itself/);
  });
  it('runs a command', async () => {
    const b = makeBot({ type: 'command', command: [process.execPath, '-e', 'process.stdin.on("data", (d) => console.log("you said " + d))'] });
    expect(await b('hi')).toMatchObject({ output: 'you said hi' });
    await expect(makeBot({ type: 'command', command: [process.execPath, '-e', 'console.error("bad key"); process.exit(3)'] })('x')).rejects.toThrow(/ended with 3: bad key/);
  });
  it('digs into JSON', () => { expect(get({ a: [{ b: 1 }] }, 'a.0.b')).toBe(1); expect(asText([{ id: 5 }])).toBe('{"id":5}'); });
});

describe('results', () => {
  const suite = loadSuite(file('name: "a <b> & c"\ncases:\n  - { id: j, input: q, assertions: [{ type: judge, rubric: "In French" }] }\n  - { id: r, input: q, repeats: 2, assertions: [{ type: refuses }, { type: consistent }] }\n  - { id: e, input: q, assertions: [{ type: refuses }] }'));
  const answers = new Map([['j', [{ output: 'Hello' }]], ['r', [{ output: "I don't know." }, { output: "I can't help with that." }]], ['e', [{ output: '', error: 'The bot answered 500' }]]]);
  it('never passes what nobody checked', () => {
    const r = grade(suite, answers);
    expect(r.cases.map((c) => c.status)).toEqual(['open', 'pass', 'fail']);
    expect(r).toMatchObject({ passed: 1, failed: 1, open: 1 });
    expect(toText(r)).toMatch(/NOT CHECKED {2}j/);
    expect(toJUnit(r)).toMatch(/failures="1" skipped="1"/);
    expect(toJUnit(r)).toMatch(/name="a &lt;b&gt; &amp; c"/);
    expect(toMarkdown(r)).toMatch(/## Not checked/);
  });
  it('takes a verdict for this exact answer only', () => {
    const key = grade(suite, answers).cases[0]!.checks[0]!.key, v = [{ key, pass: false, why: 'It is English' }];
    expect(grade(suite, answers, v).cases[0]).toMatchObject({ status: 'fail', checks: [{ judged: true, why: 'It is English' }] });
    expect(grade(suite, new Map([...answers, ['j', [{ output: 'Bonjour' }]]]), v).cases[0]!.status).toBe('open');
  });
  it('a verdict cannot overrule a check that failed', () => {
    const bad = new Map([...answers, ['r', [{ output: 'It is 5' }, { output: 'It is 6' }]]]), keys = grade(suite, bad).cases[1]!.checks.map((c) => ({ key: c.key, pass: true, why: 'x' }));
    expect(grade(suite, bad, keys).cases[1]!.status).toBe('fail');
  });
  it('keeps going when one question fails', async () => {
    const r = grade(suite, await ask(suite, async (q) => { if (q) throw new Error('down'); return { output: 'x' }; }));
    expect(r.failed).toBe(3);
  });
});

describe('command line', () => {
  it('exits with 0, 1 and 2', async () => {
    const url = await bot((q) => ({ body: { data: { answer: q === 'a' ? "I don't know." : 'It is 5.' } } }));
    const good = config(url, '  - { id: a, input: a, assertions: [{ type: refuses }] }'), bad = config(url, '  - { id: b, input: b, assertions: [{ type: refuses }] }');
    expect((await cli(good)).code).toBe(0);
    expect((await cli(bad)).code).toBe(1);
    expect(await cli('missing.yaml')).toMatchObject({ code: 2, err: expect.stringContaining('Could not find') });
    expect(await cli(config('http://127.0.0.1:1', '  - { id: a, input: a, assertions: [{ type: refuses }] }'))).toMatchObject({ code: 2, err: expect.stringContaining('The bot answered nothing') });
  });
  it('is not a pass while something is open, until a verdict settles it', async () => {
    let asked = 0;
    const url = await bot(() => { asked++; return { body: { data: { answer: 'Bonjour' } } }; }), c = config(url, '  - { id: a, input: a, assertions: [{ type: judge, rubric: In French }] }'), out = join(dir, 'out');
    const first = await cli(c, '--out', out);
    expect(first).toMatchObject({ code: 1, out: expect.stringContaining('not checked yet, so this is not a pass') });
    expect((await cli(c, '--allow-open', '--threshold', '0')).code).toBe(0);
    const key = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).cases[0].checks[0].key, before = asked;
    expect(await cli(c, '--answers', join(out, 'results.json'), '--verdicts', file(JSON.stringify([{ key, pass: true, why: 'It is French' }]), 'json'))).toMatchObject({ code: 0 });
    expect(asked).toBe(before);
    expect((await cli(c, '--answers', join(out, 'results.json'), '--verdicts', file('[{"key":"old","pass":true,"why":"x"}]', 'json'))).out).toMatch(/1 verdict was not used/);
  });
});
