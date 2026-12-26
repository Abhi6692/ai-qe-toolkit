#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { gitDiff, parseDiff } from './diff.js';
import { readReports } from './junit.js';
import { redact, toMarkdown, toText } from './report.js';
import { triage } from './triage.js';

const HELP = `triage-ci: group failed tests by cause and say where to look first

Usage
  triage-ci <report.xml | folder>...            Read JUnit XML reports
  triage-ci test-results --base main            Also use what changed since main

Options
  --base <ref>       Compare with this git ref. Settles most "not sure" answers
  --diff <file>      Use a saved diff instead of git
  --format <name>    text (default), markdown or json
  --summary <file>   Also append the Markdown report to this file
  --fail-on <what>   none (default), app (an app problem was found) or any
  -h, --help         Show this help

Exit codes: 0 fine, 1 --fail-on matched, 2 something went wrong
`;

function main(): number {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' }, diff: { type: 'string' }, format: { type: 'string', default: 'text' }, summary: { type: 'string' },
      'fail-on': { type: 'string', default: 'none' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help || positionals.length === 0) { process.stdout.write(HELP); return o.help ? 0 : 2; }
  if (!['text', 'markdown', 'json'].includes(o.format)) throw new Error('--format must be text, markdown or json');
  if (!['none', 'app', 'any'].includes(o['fail-on'])) throw new Error('--fail-on must be none, app or any');
  if (o.base && o.diff) throw new Error('Use --base or --diff, not both');

  const run = readReports(positionals);
  if (run.files === 0) throw new Error('No JUnit XML reports found. Turn on the JUnit reporter of your test runner.');
  const diff = o.diff ? readFileSync(o.diff, 'utf8') : o.base ? gitDiff(o.base) : undefined;
  const t = redact(triage(run, diff === undefined ? undefined : parseDiff(diff)));

  if (o.summary) appendFileSync(o.summary, toMarkdown(t));
  const json = (): string => `${JSON.stringify({ ...t, groups: t.groups.map(({ key, failures, ...g }) => ({ ...g, tests: failures.map((f) => ({ suite: f.suite, name: f.name, where: f.where })) })) }, null, 2)}\n`;
  process.stdout.write(o.format === 'json' ? json() : o.format === 'markdown' ? toMarkdown(t) : toText(t));
  if (o['fail-on'] === 'any') return t.failed ? 1 : 0;
  return o['fail-on'] === 'app' && t.groups.some((g) => g.cause === 'app') ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`triage-ci: ${(e as Error).message}\n`);
  process.exitCode = 2;
}
