#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildReport, toMarkdown } from './report.js';
import { readTrace } from './trace.js';

const HELP = `write-bug: turn a Playwright trace into a bug report

Usage
  write-bug <trace.zip>                 Print the report
  write-bug <trace.zip | folder> --out bugs
                                        Save one report and one screenshot per trace

Options
  --out <folder>     Where to save the reports
  --format <name>    markdown (default) or json
  --no-screenshot    Leave the screenshot out
  -h, --help         Show this help

Passwords, tokens and card numbers are hidden in the text. Screenshots are not
changed, so look at them before you share them.
`;

function* traces(path: string): Generator<string> {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) throw new Error(`No such file or folder: ${path}`);
  if (stat.isFile()) { yield path; return; }
  for (const e of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory() && e.name !== 'node_modules') yield* traces(join(path, e.name));
    else if (e.isFile() && /trace.*\.zip$/i.test(e.name)) yield join(path, e.name);
  }
}

const slug = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'bug';

function main(): number {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, format: { type: 'string', default: 'markdown' }, 'no-screenshot': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (o.help || positionals.length === 0) { process.stdout.write(HELP); return o.help ? 0 : 2; }
  if (!['markdown', 'json'].includes(o.format)) throw new Error('--format must be markdown or json');

  const files = [...new Set(positionals.flatMap((p) => [...traces(p)]))];
  if (files.length === 0) throw new Error('No trace zip files found. In playwright.config, set use: { trace: "retain-on-failure" }.');
  if (files.length > 1 && !o.out) throw new Error(`Found ${files.length} traces. Add --out <folder> to save one report for each.`);

  const used = new Set<string>();
  let failed = 0;
  for (const file of files) {
    try {
      const trace = readTrace(readFileSync(file));
      const report = buildReport(trace);
      const render = (shot?: string): string => (o.format === 'json' ? `${JSON.stringify({ ...report, screenshot: shot }, null, 2)}\n` : toMarkdown(report, shot));
      if (!o.out) { process.stdout.write(render()); continue; }
      const base = slug(report.test || basename(dirname(file)));
      let name = base;
      for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
      used.add(name);
      mkdirSync(o.out, { recursive: true });
      const shot = trace.screenshot && !o['no-screenshot'] ? `${name}.${trace.screenshot[0] === 0x89 ? 'png' : 'jpg'}` : undefined;
      if (shot) writeFileSync(join(o.out, shot), trace.screenshot!);
      const path = join(o.out, `${name}.${o.format === 'json' ? 'json' : 'md'}`);
      writeFileSync(path, render(shot));
      process.stdout.write(`${path}\n  ${report.title}\n`);
    } catch (e) {
      failed++;
      process.stderr.write(`write-bug: ${file}: ${(e as Error).message}\n`);
    }
  }
  return failed ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`write-bug: ${(e as Error).message}\n`);
  process.exitCode = 2;
}
