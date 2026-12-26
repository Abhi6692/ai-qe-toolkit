#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { type CaseFile, readCases } from './cases.js';
import { check } from './check.js';
import { checkText, planText, toGherkin, toMarkdown, toTestRail, toXray } from './export.js';
import { type Story, parseStories } from './parse.js';
import { questions } from './questions.js';
import { allRules, draftCases } from './rules.js';

const HELP = `story-tests: find every rule in a user story, and check that your test cases cover them

Usage
  story-tests plan <story.md>                    Questions to ask, the rules, and drafted boundary tests
  story-tests check <story.md> <cases>           What these test cases miss, or made up
  story-tests export <story.md> <cases> --out d  Write Markdown, Gherkin, TestRail and Xray files

<cases> is .json, .feature, or a .csv from TestRail or Xray. Use - to read the story from standard input.

Options
  --story <key or n>  Which story, when the file holds more than one
  --format <name>     text (default) or json, for plan and check
  --strict            check: exit with 1 when there are gaps
  --out <dir>         export: where to write (default: test-design)
  -h, --help          Show this help

Exit codes: 0 fine, 1 --strict found gaps, 2 something went wrong
`;

function pick(stories: Story[], which: string | undefined): Story {
  if (which === undefined) {
    if (stories.length > 1) throw new Error(`This file holds ${stories.length} stories. Choose one with --story:\n${stories.map((s, i) => `  ${s.key ?? i + 1}  ${s.title}`).join('\n')}`);
    return stories[0]!;
  }
  const s = stories.find((x) => x.key?.toLowerCase() === which.toLowerCase()) ?? stories[Number(which) - 1];
  if (!s) throw new Error(`No story "${which}" in this file.`);
  return s;
}

function main(): number {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: { story: { type: 'string' }, format: { type: 'string', default: 'text' }, strict: { type: 'boolean' }, out: { type: 'string', default: 'test-design' }, help: { type: 'boolean', short: 'h' } },
  });
  const [command, file, casesFile] = positionals;
  if (o.help || !command) { process.stdout.write(HELP); return o.help ? 0 : 2; }
  if (!['plan', 'check', 'export'].includes(command)) throw new Error(`Unknown command "${command}". Use plan, check or export.`);
  if (!['text', 'json'].includes(o.format)) throw new Error('--format must be text or json');
  if (!file) throw new Error('Which story? Give a file.');
  const read = (p: string): string => { try { return readFileSync(p === '-' ? 0 : p, 'utf8'); } catch { throw new Error(`Could not read ${p}`); } };
  const story = pick(parseStories(read(file)), o.story);
  const rules = allRules(story), qs = questions(story);
  const print = (json: unknown, text: string): void => { process.stdout.write(o.format === 'json' ? `${JSON.stringify(json, null, 2)}\n` : text); };

  if (command === 'plan') {
    const drafts = draftCases(story);
    print({ story, questions: qs, rules: rules.map((r) => ({ id: r.id, text: r.text, limits: r.limits.map((l) => l.text), drafted: drafts.some((c) => c.covers.includes(r.id)) })), cases: drafts }, planText(story, rules, qs, drafts));
    return 0;
  }
  if (!casesFile) throw new Error('Which test cases? Give a .json, .feature or .csv file.');
  const text = read(casesFile);
  let given: CaseFile;
  try { given = readCases(casesFile, text); } catch (e) { throw new Error(`${casesFile}: ${(e as Error).message}`); }
  const { cases } = given;
  const result = check(story, cases, given.waiting);

  if (command === 'check') {
    print({ rules: result.coverage.map((c) => ({ id: c.rule.id, text: c.rule.text, cases: c.cases, missing: c.missing, ...(c.waiting && { waiting: c.waiting }) })), findings: result.findings }, checkText(story, result));
    return o.strict && result.findings.some((f) => f.level === 'gap') ? 1 : 0;
  }
  mkdirSync(o.out, { recursive: true });
  const name = (story.key ?? (file === '-' ? 'story' : basename(file).replace(/\.\w+$/, ''))).toLowerCase().replace(/[^\w-]+/g, '-');
  const files = { md: toMarkdown(story, result, cases, qs), feature: toGherkin(story, cases, given.waiting), 'testrail.csv': toTestRail(story, cases), 'xray.csv': toXray(story, cases) };
  for (const [ext, body] of Object.entries(files)) { const p = join(o.out, `${name}.${ext}`); writeFileSync(p, body); process.stdout.write(`Wrote ${p}\n`); }
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`story-tests: ${(e as Error).message}\n`);
  process.exitCode = 2;
}
