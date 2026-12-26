import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { check } from '../src/check.js';
import { readCases } from '../src/cases.js';
import { parseStories } from '../src/parse.js';

const CLI = join(import.meta.dirname, '../dist/cli.mjs');
const STORIES = join(import.meta.dirname, '../../../examples/stories');
const STORY = join(STORIES, 'password-reset.md');
let dir: string;
const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'story-')); });

const S = parseStories('# X-1 Codes\nAs a buyer, I want to use a code so that I pay less.\n\n## Acceptance criteria\n- A code is 4 to 12 characters and can be used only once\n- An unknown code shows "Unknown code"\n')[0]!;
const tc = (covers: string[], steps: string[], expected = 'The code is accepted', more = {}) => ({ id: 'T1', title: 'A test', type: 'negative', priority: 'P1', preconditions: [], steps, expected, covers, ...more });
const problems = (...cases: ReturnType<typeof tc>[]) => check(S, cases).findings.map((f) => `${f.where} ${f.problem}`);

describe('check', () => {
  it('reports a rule without a test', () => expect(problems(tc(['AC2.1'], ['Enter ABC']))).toEqual(expect.arrayContaining(['AC1.1 rule-not-tested', 'AC1.2 rule-not-tested'])));
  it('does not let one test cover a criterion with two rules', () => expect(problems(tc(['AC1'], ['Enter ABCD']))).toContain('AC1 which-rule'));
  it('reports the sides of a limit nobody tries', () => {
    const f = check(S, [tc(['AC1.1'], ['Enter a code of 3 characters']), tc(['AC1.1'], ['Enter "ABCD"'])]).findings.find((x) => x.where === 'AC1.1');
    expect(f?.message).toContain('Not tested: 12 characters, 13 characters');
  });
  it('spots a made-up number', () => {
    expect(problems(tc(['AC2.1'], ['Enter ABC'], 'The code is blocked for 15 minutes'))).toContain('T1 not-in-story');
    expect(problems(tc(['AC2.1'], ['Enter ABC'], 'The page shows "Unknown code"'))).not.toContain('T1 not-in-story');
  });
  it.each(['Works as expected', 'Correct', 'It should be handled gracefully', ''])('refuses the expected result "%s"', (e) => expect(problems(tc(['AC2.1'], ['Enter ABC'], e))).toContain('T1 no-clear-result'));
  it('reports references that do not exist, repeats and missing steps', () => {
    expect(problems(tc(['AC9'], ['Enter ABC']))).toContain('T1 unknown-rule');
    expect(problems(tc(['AC2.1'], ['Enter ABC']), tc(['AC2.1'], ['enter abc.'], undefined, { id: 'T2' }))).toContain('T2 duplicate');
    expect(problems(tc(['AC2.1'], []))).toContain('T1 no-steps');
  });
  it('keeps a rule that waits for an answer visible, but not as a gap', () => {
    const r = check(S, [], { 'AC2.1': 'Which codes?' });
    expect(r.findings.filter((f) => f.where === 'AC2.1')).toMatchObject([{ problem: 'waiting', level: 'check' }]);
    expect(r.coverage.at(-1)).toMatchObject({ cases: [], waiting: 'Which codes?' });
  });
});

describe('story-tests', () => {
  it('plans', () => {
    const r = run('plan', STORY);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('! AC3.2 The new password must include a number');
    expect(JSON.parse(run('plan', STORY, '--format', 'json').stdout).rules).toHaveLength(9);
  });
  it('finds the gaps the older tool marked as covered', () => {
    const r = run('check', STORY, join(STORIES, 'password-reset.older-tool.csv'), '--strict');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('AC3: Holds 2 rules');
    expect(r.stdout).toContain('Not tested: just under 1 hour, just over 1 hour');
  });
  it('accepts the complete example', () => {
    const r = run('check', STORY, join(STORIES, 'password-reset.cases.json'), '--strict');
    expect(r.stdout).toContain('11 test cases fully cover 8 of 9 rules');
    expect(r.stdout).toContain('AC6.1: Waiting for an answer');
    expect(r.stdout).not.toContain('Gaps');
    expect(r.status).toBe(0);
  });
  it('exports files that read back the same', () => {
    expect(run('export', STORY, join(STORIES, 'password-reset.cases.json'), '--out', 'out').status).toBe(0);
    const want = readCases('a.json', readFileSync(join(STORIES, 'password-reset.cases.json'), 'utf8')).cases;
    for (const ext of ['feature', 'testrail.csv', 'xray.csv']) {
      const got = readCases(ext === 'feature' ? 'a.feature' : ext, readFileSync(join(dir, `out/auth-88.${ext}`), 'utf8')).cases;
      expect(got.map((c) => [c.title, c.covers, c.steps.length]), ext).toEqual(want.map((c) => [c.title, c.covers, c.steps.length]));
    }
  });
  it('does not let a cell run as a formula', () => {
    writeFileSync(join(dir, 'f.json'), JSON.stringify([{ title: '=HYPERLINK("http://x")', steps: ['@SUM(1)'], expected: '- 5 is shown', covers: ['AC1.1'] }]));
    run('export', STORY, 'f.json', '--out', 'f');
    const csv = readFileSync(join(dir, 'f/auth-88.xray.csv'), 'utf8');
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain(`"'@SUM(1)"`);
  });
  it('explains what went wrong', () => {
    writeFileSync(join(dir, 'two.md'), 'As a user, I want a\n\nAs a user, I want b\n');
    writeFileSync(join(dir, 'bad.json'), '{');
    expect(run('plan', 'two.md')).toMatchObject({ status: 2, stderr: expect.stringContaining('Choose one with --story') });
    expect(run('plan', 'two.md', '--story', '2').status).toBe(0);
    expect(run('check', STORY, 'bad.json')).toMatchObject({ status: 2, stderr: expect.stringContaining('bad.json') });
    expect(run('plan', 'nope.md')).toMatchObject({ status: 2, stderr: expect.stringContaining('Could not read nope.md') });
    expect(run('magic', 'two.md').status).toBe(2);
  });
});
