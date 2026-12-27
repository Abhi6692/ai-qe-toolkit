#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { makeBot } from './bots.js';
import type { Answer } from './checks.js';
import { toJUnit, toMarkdown, toText } from './report.js';
import { ask, grade, type Verdict } from './run.js';
import { loadSuite } from './suite.js';

const HELP = `chatbot-tester: ask a chatbot your test questions and check its answers

Usage
  chatbot-tester <config.yaml> [options]

Options
  --answers <file>     Check the answers saved in this results.json again, without asking the bot
  --verdicts <file>    A JSON list of { "key", "pass", "why" } for checks that a person or Claude has judged
  --only <text>        Only cases whose id or category contains this. Can be repeated
  --repeats <n>        Ask every question this many times, unless the case says otherwise
  --threshold <0..1>   The share of cases that must pass (default: from the config, or 1)
  --allow-open         Do not fail because of checks that nobody has judged yet
  --format <name>      text (default) or json
  --out <dir>          Also write report.md, junit.xml and results.json
  -h, --help           Show this help

A check that could not be decided is "not checked". It never counts as passed.
Exit codes: 0 enough cases passed and nothing is open, 1 not, 2 something went wrong
`;
const json = (path: string, what: string): any => { let t: string; try { t = readFileSync(path, 'utf8'); } catch { throw new Error(`Could not read ${path}`); } try { return JSON.parse(t); } catch { throw new Error(`${path} is not valid JSON (${what})`); } };

async function main(): Promise<number> {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
    answers: { type: 'string' }, verdicts: { type: 'string' }, only: { type: 'string', multiple: true, default: [] }, repeats: { type: 'string' }, threshold: { type: 'string' },
    'allow-open': { type: 'boolean' }, format: { type: 'string', default: 'text' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } });
  if (o.help || !positionals[0]) { process.stdout.write(HELP); return o.help ? 0 : 2; }
  if (!['text', 'json'].includes(o.format)) throw new Error('--format must be text or json');
  const suite = loadSuite(positionals[0]);
  if (o.repeats !== undefined) { const n = Number(o.repeats); if (!Number.isInteger(n) || n < 1) throw new Error('--repeats must be a whole number above 0'); suite.repeats = n; }
  if (o.threshold !== undefined) { const n = Number(o.threshold); if (!(n >= 0 && n <= 1)) throw new Error('--threshold goes from 0 to 1, for example 0.9'); suite.threshold = n; }
  if (o.only.length) { suite.cases = suite.cases.filter((c) => o.only.some((t) => `${c.id} ${c.category}`.toLowerCase().includes(t.toLowerCase()))); if (!suite.cases.length) throw new Error(`No case contains ${o.only.map((t) => `"${t}"`).join(' or ')}`); }

  let answers: Map<string, Answer[]>;
  if (o.answers) {
    const saved = json(o.answers, 'expected the results.json of an earlier run');
    if (!Array.isArray(saved?.cases)) throw new Error(`${o.answers} has no "cases". Use the results.json of an earlier run`);
    const same = new Map<string, Answer[]>(saved.cases.map((c: { id: string; input: string; answers: Answer[] }) => [`${c.id}\n${c.input}`, c.answers ?? []]));
    answers = new Map(suite.cases.map((c) => [c.id, same.get(`${c.id}\n${c.input}`) ?? []]));
  } else {
    let n = 0; const total = suite.cases.reduce((s, c) => s + (c.repeats ?? suite.repeats), 0);
    answers = await ask(suite, makeBot(suite.bot!), (id) => { if (process.stderr.isTTY) process.stderr.write(`\r\x1b[K${++n} of ${total}: ${id}`); });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    const all = [...answers.values()].flat();
    if (all.every((a) => a.error)) throw new Error(`The bot answered nothing. ${all[0]!.error}`);
  }
  const verdicts: Verdict[] = o.verdicts ? json(o.verdicts, 'expected a list of verdicts') : [];
  if (!Array.isArray(verdicts) || verdicts.some((v) => typeof v?.key !== 'string' || typeof v.pass !== 'boolean' || typeof v.why !== 'string' || !v.why.trim())) throw new Error(`${o.verdicts}: every verdict needs a "key", "pass" (true or false) and "why"`);
  const result = grade(suite, answers, verdicts), used = new Set(result.cases.flatMap((c) => c.checks.filter((k) => k.judged).map((k) => k.key))), stale = verdicts.filter((v) => !used.has(v.key)).length;
  process.stdout.write(o.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : toText(result));
  if (o.out) {
    mkdirSync(o.out, { recursive: true });
    for (const [name, body] of [['report.md', toMarkdown(result)], ['junit.xml', toJUnit(result)], ['results.json', `${JSON.stringify(result, null, 2)}\n`]] as const) writeFileSync(join(o.out, name), body);
  }
  const enough = result.passed / result.total >= suite.threshold, fine = enough && (!result.open || o['allow-open'] === true);
  if (o.format === 'text') {
    if (stale) process.stdout.write(`\n${stale} verdict${stale === 1 ? ' was' : 's were'} not used: no open check has that key. Verdicts only count for the exact answer they were given for.\n`);
    process.stdout.write(`\n${fine ? 'OK' : 'NOT OK'}: ${Math.round((100 * result.passed) / result.total)}% passed, ${Math.round(suite.threshold * 100)}% needed${result.open && !o['allow-open'] ? `. ${result.open === 1 ? 'One case is' : `${result.open} cases are`} not checked yet, so this is not a pass` : ''}\n`);
    if (o.out) process.stdout.write(`Wrote ${join(o.out, 'report.md')}, junit.xml and results.json\n`);
  }
  return fine ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }, (e: Error) => { process.stderr.write(`chatbot-tester: ${e.message}\n`); process.exitCode = 2; });
