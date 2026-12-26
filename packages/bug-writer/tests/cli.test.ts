import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { click, traceZip } from './fixtures.js';

const cli = resolve(import.meta.dirname, '../dist/cli.mjs');
let dir: string;
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
const zip = traceZip({ actions: [click('Pay')], error: 'Error: no', browser: [{ type: 'screencast-frame', timestamp: 500, sha1: 'a.jpeg' }], files: { 'resources/a.jpeg': 'picture' } });

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'write-bug-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('prints one report without writing files', () => {
  writeFileSync(join(dir, 'trace.zip'), zip);
  expect(run('trace.zip').stdout).toContain('1. Click the "Pay" button');
  expect(readdirSync(dir)).toEqual(['trace.zip']);
});

it('saves a report and screenshot for every trace in a folder, without overwriting', () => {
  for (const d of ['a', 'a-retry1']) { mkdirSync(join(dir, 'results', d), { recursive: true }); writeFileSync(join(dir, 'results', d, 'trace.zip'), zip); }
  expect(run('results').status).toBe(2);
  expect(run('results', '--out', 'bugs').status).toBe(0);
  expect(readdirSync(join(dir, 'bugs')).sort()).toEqual(['pays-for-an-order-2.jpg', 'pays-for-an-order-2.md', 'pays-for-an-order.jpg', 'pays-for-an-order.md']);
  expect(readFileSync(join(dir, 'bugs/pays-for-an-order-2.md'), 'utf8')).toContain('](pays-for-an-order-2.jpg)');
});

it('leaves the screenshot out when asked', () => {
  writeFileSync(join(dir, 'trace.zip'), zip);
  run('trace.zip', '--out', 'bugs', '--no-screenshot');
  expect(readdirSync(join(dir, 'bugs'))).toEqual(['pays-for-an-order.md']);
});

it('explains bad input and still handles the good files', () => {
  mkdirSync(join(dir, 'r/x'), { recursive: true });
  writeFileSync(join(dir, 'r/trace.zip'), zip);
  writeFileSync(join(dir, 'r/x/trace.zip'), 'not a zip');
  const { status, stderr } = run('r', '--out', 'bugs');
  expect(status).toBe(1);
  expect(stderr).toContain('not a readable zip file');
  expect(readdirSync(join(dir, 'bugs'))).toContain('pays-for-an-order.md');
  expect(run('nope').stderr).toBe('write-bug: No such file or folder: nope\n');
  mkdirSync(join(dir, 'empty'));
  expect(run('empty').stderr).toContain('retain-on-failure');
});
