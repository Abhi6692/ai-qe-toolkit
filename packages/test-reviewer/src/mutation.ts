import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { MutationResult, Survivor } from './types.js';

/** Reads a report in the mutation-testing-elements format, which StrykerJS writes. */
export function readMutationReport(path: string): MutationResult {
  const report = JSON.parse(readFileSync(path, 'utf8'));
  if (!report.files) throw new Error(`${path} is not a mutation testing report`);
  let detected = 0;
  let undetected = 0;
  const survivors: Survivor[] = [];
  for (const [file, data] of Object.entries<any>(report.files)) {
    const lines: string[] = data.source.split('\n');
    for (const m of data.mutants) {
      if (m.status === 'Killed' || m.status === 'Timeout') detected++;
      else if (m.status === 'Survived' || m.status === 'NoCoverage') {
        undetected++;
        const { start, end } = m.location;
        const original = start.line === end.line
          ? lines[start.line - 1]!.slice(start.column - 1, end.column - 1)
          : `${lines[start.line - 1]!.slice(start.column - 1)} …`;
        survivors.push({ file, line: start.line, mutator: m.mutatorName, original, replacement: m.replacement ?? '', covered: m.status === 'Survived' });
      }
    }
  }
  const valid = detected + undetected;
  return { score: valid ? (detected / valid) * 100 : 0, detected, valid, survivors };
}

/** Runs the project's own StrykerJS and returns the path of the JSON report. */
export function runStryker(cwd: string, configFile?: string): string {
  let dir = resolve(cwd);
  let bin = '';
  for (;;) {
    bin = join(dir, 'node_modules/@stryker-mutator/core/bin/stryker.js');
    if (existsSync(bin)) break;
    if (dirname(dir) === dir) throw new Error('StrykerJS is not installed in this project. See https://stryker-mutator.io/docs/stryker-js/getting-started/');
    dir = dirname(dir);
  }
  const started = Date.now();
  const args = [bin, 'run', ...(configFile ? [configFile] : []), '--reporters', 'json'];
  // Progress goes to stderr so that --format json stays parseable.
  const run = spawnSync(process.execPath, args, {
    cwd,
    stdio: ['ignore', 2, 2],
    // Otherwise every planted bug adds its own test summary to the GitHub job page.
    env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
  });
  const report = join(cwd, 'reports/mutation/mutation.json');
  if (!existsSync(report) || statSync(report).mtimeMs < started - 1000) {
    throw new Error(`StrykerJS wrote no report to ${report} (exit code ${run.status})`);
  }
  return report;
}
