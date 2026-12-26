// Runs the failing tests, then writes a bug report for each one.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const node = (...args) => spawnSync(process.execPath, args, { stdio: 'inherit' }).status;
rmSync('bug-reports', { recursive: true, force: true });
const playwright = join(dirname(createRequire(import.meta.url).resolve('@playwright/test/package.json')), 'cli.js');
if (node(playwright, 'test') === 0) throw new Error('The demo tests should fail: the app has planted bugs.');
process.exitCode = node('../../packages/bug-writer/dist/cli.mjs', 'test-results', '--out', 'bug-reports');
