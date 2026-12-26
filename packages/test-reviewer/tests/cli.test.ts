import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const cli = resolve(import.meta.dirname, '../dist/cli.mjs');
let dir: string;
const run = (...args: string[]): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, stdio: 'ignore' });
const write = (name: string, text: string): void => writeFileSync(join(dir, name), text);

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'review-tests-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('sets the exit code from --fail-on', () => {
  write('a.test.ts', 'it("a", () => { expect(run()).toBeDefined(); });');
  expect(run().status).toBe(0);
  expect(run('--fail-on', 'warning').status).toBe(1);
  write('a.test.ts', 'it("a", () => { run(); });');
  expect(run().status).toBe(1);
  expect(run('--fail-on', 'none').status).toBe(0);
});

it('exits 2 with a short message on bad input', () => {
  expect(run('missing-folder')).toMatchObject({ status: 2, stderr: 'review-tests: No such file or folder: missing-folder\n' });
  expect(run('--fail-on', 'maybe').status).toBe(2);
});

it('reports a file it cannot parse and carries on', () => {
  write('bad.test.ts', 'it("a", () => {{{ ');
  write('ok.test.ts', 'it("a", () => { expect(run()).toBe(1); });');
  const report = JSON.parse(run('--format', 'json').stdout);
  expect(report.tests).toBe(1);
  expect(report.unreadable).toEqual([expect.stringContaining('bad.test.ts')]);
});

it('--base reviews changed tests only, from a subfolder too', () => {
  git('init', '-b', 'main');
  mkdirSync(join(dir, 'sub dir'));
  write('old.test.ts', 'it("old", () => { run(); });');
  write('sub dir/a.test.ts', 'it("total", () => { expect(total()).toBe(290); });');
  git('add', '.');
  git('commit', '-m', 'first');
  git('checkout', '-b', 'fix');
  write('sub dir/a.test.ts', 'it("total", () => { expect(total()).toBe(250); });');
  write('new.test.ts', 'it("new", () => { run(); });');
  const report = JSON.parse(run('--base', 'main', '--format', 'json').stdout);
  expect(report.findings.map((f: { file: string; rule: string }) => `${f.file} ${f.rule}`)).toEqual(['new.test.ts no-assertion', 'sub dir/a.test.ts expected-changed']);
});

it('reads a mutation report and enforces --min-mutation', () => {
  const at = (line: number, a: number, b: number): object => ({ start: { line, column: a }, end: { line, column: b } });
  write('m.json', JSON.stringify({ files: { 'a.ts': { source: 'a >= 5', mutants: [
    { status: 'Killed', location: at(1, 1, 7), mutatorName: 'X', replacement: 'true' },
    { status: 'Survived', location: at(1, 1, 7), mutatorName: 'X', replacement: 'a > 5' },
    { status: 'NoCoverage', location: at(1, 1, 2), mutatorName: 'X', replacement: 'b' },
    { status: 'CompileError', location: at(1, 1, 2), mutatorName: 'X', replacement: 'c' },
  ] } } }));
  const { stdout, status } = run('--mutation', 'm.json', '--min-mutation', '50');
  expect(status).toBe(1);
  expect(stdout).toContain('Mutation score: 33.3%  (tests caught 1 of 3 planted bugs)');
  expect(stdout).toContain('missed  a.ts:1  a >= 5  →  a > 5');
  expect(run('--mutation', 'm.json', '--min-mutation', '30').status).toBe(0);
});

it('writes GitHub annotations and a Markdown summary', () => {
  write('a.test.ts', 'it("a | b", () => { run(); });');
  const { stdout } = run('--format', 'github', '--summary', 'out.md');
  expect(stdout).toBe('::error file=a.test.ts,line=1,title=no-assertion::The test checks nothing. It can only fail if the code throws. Assert on the result or the visible effect.\n');
  expect(readFileSync(join(dir, 'out.md'), 'utf8')).toContain('a \\| b');
});
