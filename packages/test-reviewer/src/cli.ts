#!/usr/bin/env node
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { changedSince, compareTests, contentAt } from './diff.js';
import { readMutationReport, runStryker } from './mutation.js';
import { count, toGithub, toMarkdown, toText, type Result } from './report.js';
import { reviewSource } from './review.js';

const HELP = `review-tests: find tests that pass but prove little

Usage
  review-tests [paths...]            Review test files or folders (default: .)
  review-tests --base main           Review only test files changed since main,
                                     and flag edits that made a test easier to pass

Options
  --base <ref>             Compare with this git ref
  --run-mutation           Run the project's StrykerJS and report the bugs its tests miss
  --stryker-config <file>  Config file for --run-mutation
  --mutation <file>        Use an existing StrykerJS JSON report instead
  --min-mutation <n>       Exit 1 when the mutation score is below n
  --fail-on <level>        error (default), warning or none
  --format <name>          text (default), markdown, json or github
  --summary <file>         Also append the Markdown report to this file
  -h, --help               Show this help

Silence a finding with "// qe-ignore <rule>" on the line or the line above.
`;

const TEST_FILE = /(\.(test|spec|cy|e2e)\.[cm]?[jt]sx?|(^|\/)__tests__\/.+\.[cm]?[jt]sx?)$/;
const SOURCE_FILE = /\.([cm]?[jt]sx?|vue|svelte)$/;
const IGNORED = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.stryker-tmp']);
const posix = (p: string): string => p.split(sep).join('/');

function* listFiles(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && !IGNORED.has(e.name)) yield* listFiles(join(dir, e.name));
    else if (e.isFile()) yield join(dir, e.name);
  }
}

function findTests(paths: string[]): string[] {
  const found = new Set<string>();
  for (const p of paths) {
    if (statSync(p, { throwIfNoEntry: false })?.isFile()) { found.add(p); continue; }
    if (!statSync(p, { throwIfNoEntry: false })) throw new Error(`No such file or folder: ${p}`);
    for (const f of listFiles(p)) if (TEST_FILE.test(posix(f))) found.add(f);
  }
  return [...found].sort();
}

function main(): number {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' }, 'run-mutation': { type: 'boolean' }, 'stryker-config': { type: 'string' },
      mutation: { type: 'string' }, 'min-mutation': { type: 'string' }, 'fail-on': { type: 'string', default: 'error' },
      format: { type: 'string', default: 'text' }, summary: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help) { process.stdout.write(HELP); return 0; }
  const oneOf = (name: string, value: string, allowed: string[]): void => {
    if (!allowed.includes(value)) throw new Error(`--${name} must be one of: ${allowed.join(', ')}`);
  };
  oneOf('fail-on', o['fail-on'], ['error', 'warning', 'none']);
  oneOf('format', o.format, ['text', 'markdown', 'json', 'github']);
  const min = o['min-mutation'] === undefined ? undefined : Number(o['min-mutation']);
  if (min !== undefined && !(min >= 0 && min <= 100)) throw new Error('--min-mutation must be a number from 0 to 100');
  if (min !== undefined && !o.mutation && !o['run-mutation']) throw new Error('--min-mutation needs --mutation or --run-mutation');

  const cwd = process.cwd();
  const result: Result = { files: 0, tests: 0, findings: [], unreadable: [] };
  const review = (file: string, label: string): ReturnType<typeof reviewSource> | undefined => {
    try {
      const r = reviewSource(readFileSync(file, 'utf8'), label);
      result.files++;
      result.tests += r.tests.length;
      result.findings.push(...r.findings);
      return r;
    } catch (e) {
      result.unreadable.push(`${label} (${(e as Error).message})`);
      return undefined;
    }
  };

  if (o.base) {
    const { root, mergeBase, changes } = changedSince(o.base, cwd);
    const scope = positionals.map((p) => posix(relative(root, resolve(p))));
    const inScope = (f: string): boolean => scope.length === 0 || scope.some((p) => p === '' || f === p || f.startsWith(`${p}/`));
    const sourceChanged = changes.some((c) => SOURCE_FILE.test(c.file) && !TEST_FILE.test(c.file));
    for (const c of changes.filter((c) => TEST_FILE.test(c.file) && inScope(c.file))) {
      const after = c.status === 'D' ? { tests: [] } : review(resolve(root, c.file), c.file);
      if (c.status === 'A' || !after) continue;
      const before = reviewSource(contentAt(mergeBase, c.file, root), c.file);
      result.findings.push(...compareTests(before.tests, after.tests, c.file, sourceChanged));
    }
  } else {
    for (const f of findTests(positionals.length ? positionals : ['.'])) review(f, posix(relative(cwd, resolve(f))));
  }

  const report = o['run-mutation'] ? runStryker(cwd, o['stryker-config']) : o.mutation;
  if (report) result.mutation = readMutationReport(report);

  const rank = { error: 0, warning: 1, info: 2 };
  result.findings.sort((a, b) => a.file.localeCompare(b.file) || rank[a.severity] - rank[b.severity] || a.line - b.line);

  const color = !!process.stdout.isTTY && !process.env.NO_COLOR;
  const print = { text: () => toText(result, color), markdown: () => toMarkdown(result), json: () => JSON.stringify(result, null, 2), github: () => toGithub(result) };
  const output = print[o.format as keyof typeof print]();
  if (output) process.stdout.write(`${output}\n`);
  if (o.summary) appendFileSync(o.summary, `${toMarkdown(result)}\n`);

  if (min !== undefined && result.mutation!.score < min) return 1;
  if (o['fail-on'] === 'none') return 0;
  return count(result, 'error') > 0 || (o['fail-on'] === 'warning' && count(result, 'warning') > 0) ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`review-tests: ${(e as Error).message.split('\n')[0]}\n`);
  process.exitCode = 2;
}
