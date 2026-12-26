import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseJUnit } from '../src/junit.js';
import { MISMATCH, tc, xml } from './cases.js';

const CLI = join(import.meta.dirname, '../dist/cli.mjs');
let dir: string;
const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'triage-'));
  mkdirSync(join(dir, 'out/deep'), { recursive: true });
  writeFileSync(join(dir, 'out/a.xml'), xml(tc('one'), tc('two', MISMATCH), tc('three', MISMATCH.replaceAll('240', '999'))));
  writeFileSync(join(dir, 'out/deep/b.xml'), xml(tc('four', 'Error: connect ECONNREFUSED 127.0.0.1:1'), tc('five', 'Error: connect ECONNREFUSED 127.0.0.1:2')));
  writeFileSync(join(dir, 'out/pom.xml'), '<project/>');
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
  mkdirSync(join(dir, 'src')); mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'src/cart.ts'), 'old\n'); writeFileSync(join(dir, 'tests/cart.test.ts'), 'line\n'.repeat(30));
  git('init', '-q', '-b', 'main'); git('add', 'src', 'tests'); git('commit', '-qm', 'a'); git('checkout', '-qb', 'work');
  writeFileSync(join(dir, 'src/cart.ts'), 'new\n'); git('commit', '-qam', 'b');
});

describe('triage-ci', () => {
  it('groups by cause across a folder and skips other XML', () => {
    const r = run('out');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('4 of 5 tests failed, for 2 likely reasons');
    expect(r.stdout).toContain('Environment (2 tests)');
    expect(r.stdout).toContain('Not sure: the app or the test (2 tests)');
    expect(r.stdout).toContain('Expected 225, received 240');
    expect(r.stdout).toContain('--base');
  });
  it('settles the unsure group with git', () => {
    const t = JSON.parse(run('out', '--base', 'main', '--format', 'json').stdout);
    expect(t.groups.map((g: { cause: string }) => g.cause)).toEqual(['app', 'environment']);
    expect(t.groups[0].tests.map((x: { name: string }) => x.name)).toEqual(['two', 'three']);
  });
  it('uses the exit code only when asked', () => {
    expect(run('out', '--fail-on', 'any').status).toBe(1);
    expect(run('out', '--fail-on', 'app').status).toBe(0);
    expect(run('out', '--fail-on', 'app', '--base', 'main').status).toBe(1);
  });
  it.each([[['none.xml'], 'No such file'], [['src'], 'No JUnit XML'], [['out/pom.xml'], 'not a JUnit report'], [['out', '--base', 'nope'], 'fetch-depth: 0'], [['out', '--format', 'pdf'], '--format']])('explains %j', (args, message) => {
    const r = run(...args);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(message);
  });
  it('never treats a branch name as a git option', () => {
    run('out', '--base=--output=owned.txt');
    expect(() => readFileSync(join(dir, 'owned.txt'))).toThrow();
  });
  it('writes Markdown that hostile test names cannot break, and hides secrets', () => {
    const name = 'a | b &lt;img src=x&gt; @team [x](http://evil)';
    writeFileSync(join(dir, 'h.xml'), xml(tc(name, 'Error: 401 for Authorization: Bearer abc.def.ghijklmnop ``` </details>')));
    const r = run('h.xml', '--format', 'markdown', '--summary', 'sum.md');
    expect(r.stdout).not.toContain('<img');
    expect(r.stdout).not.toContain('@team');
    expect(r.stdout).toContain('\\[x\\](http://evil)');
    expect(r.stdout).not.toContain('ghijklmnop');
    expect(readFileSync(join(dir, 'sum.md'), 'utf8')).toBe(r.stdout);
  });
  it('is quiet about a green run', () => {
    writeFileSync(join(dir, 'g.xml'), xml(tc('one')));
    expect(run('g.xml', '--fail-on', 'any')).toMatchObject({ status: 0, stdout: 'All 1 test passed\n' });
  });
});

describe('parseJUnit', () => {
  it('reads nested suites, errors, bare suites and Surefire retries', () => {
    const r = parseJUnit('<testsuite name="a"><testsuite name="b"><testcase name="x"><error type="E">boom &amp; bust</error></testcase></testsuite><testcase name="y"><flakyFailure message="once">z</flakyFailure></testcase><testcase name="z"><skipped/></testcase></testsuite>');
    expect(r.tests).toBe(3);
    expect(r.failures).toMatchObject([{ suite: 'b', name: 'x', type: 'E', body: 'boom & bust', flaky: false }, { name: 'y', message: 'once', flaky: true }]);
  });
  it('keeps line breaks and drops colours', () => {
    expect(parseJUnit(xml('<testcase name="x"><failure message="a&#10;b">\u001b[31mred\u001b[39m</failure></testcase>')).failures[0]).toMatchObject({ message: 'a\nb', body: 'red' });
  });
  it('reads empty suites and very long logs', () => {
    expect(parseJUnit('<testsuites/>').tests).toBe(0);
    expect(parseJUnit(xml(tc('x', '<a> "b" & '.repeat(20000)))).failures[0]!.body.length).toBeGreaterThan(150000);
  });
});
