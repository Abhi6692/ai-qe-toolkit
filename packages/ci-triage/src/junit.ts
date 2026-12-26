import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';

export interface Failure {
  suite: string;
  name: string;
  /** Class name or file, whichever the runner wrote. */
  where: string;
  type: string;
  message: string;
  body: string;
  /** Failed, then passed on a retry in the same run. */
  flaky: boolean;
}
export interface Run { tests: number; failures: Failure[] }

const LISTS = new Set(['testsuite', 'testcase', 'failure', 'error', 'flakyFailure', 'flakyError']);
const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#', trimValues: false, parseTagValue: false, parseAttributeValue: false,
  // Long logs hold thousands of &lt; and &quot;, so the default limits would reject real reports.
  processEntities: { enabled: true, maxTotalExpansions: Infinity, maxExpandedLength: Infinity },
  isArray: (name) => LISTS.has(name),
});

type Node = Record<string, any>;
const ANSI = /\x1b\[[0-9;]*m/g;
// Attribute values keep line breaks as character references, which the parser leaves alone.
const clean = (v: unknown): string => (v === undefined || v === null ? '' : String(v)).replace(/&#(?:10|xa);/gi, '\n').replace(/&#(?:9|x9);/gi, '\t').replace(/&#(?:13|xd);/gi, '').replace(ANSI, '').replace(/\r\n?/g, '\n');
const text = (n: Node | string | undefined): string => clean(typeof n === 'object' ? n['#'] : n);

export function parseJUnit(xml: string): Run {
  const doc = parser.parse(xml) as Node;
  if (!('testsuites' in doc) && !('testsuite' in doc)) throw new Error('not a JUnit report');
  const run: Run = { tests: 0, failures: [] };
  const walk = (suite: Node): void => {
    if (typeof suite !== 'object') return;
    for (const child of suite.testsuite ?? []) walk(child);
    for (const t of (suite.testcase ?? []) as Node[]) {
      run.tests++;
      const hard: Node[] = [...(t.failure ?? []), ...(t.error ?? [])];
      const soft: Node[] = [...(t.flakyFailure ?? []), ...(t.flakyError ?? [])];
      const node = hard[0] ?? soft[0];
      if (node === undefined) continue;
      run.failures.push({
        suite: clean(suite['@name']), name: clean(t['@name']) || '(unnamed)', where: clean(t['@file'] ?? t['@classname'] ?? suite['@file']),
        type: clean(node['@type']), message: clean(node['@message']).trim(), body: text(node).trim(), flaky: hard.length === 0,
      });
    }
  };
  walk({ testsuite: doc.testsuites ? (doc.testsuites.testsuite ?? []) : doc.testsuite });
  return run;
}

function* xmlFiles(path: string): Generator<string> {
  for (const e of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') yield* xmlFiles(join(path, e.name));
    else if (e.isFile() && e.name.endsWith('.xml')) yield join(path, e.name);
  }
}

/** Files are read as given. In folders, XML files that are not JUnit reports are skipped. */
export function readReports(paths: string[]): Run & { files: number } {
  const all = { tests: 0, failures: [] as Failure[], files: 0 };
  const add = (run: Run): void => { all.tests += run.tests; all.failures.push(...run.failures); all.files++; };
  for (const p of paths) {
    const stat = statSync(p, { throwIfNoEntry: false });
    if (!stat) throw new Error(`No such file or folder: ${p}`);
    if (stat.isFile()) {
      try { add(parseJUnit(readFileSync(p, 'utf8'))); } catch (e) { throw new Error(`${p}: ${(e as Error).message}`); }
      continue;
    }
    for (const f of xmlFiles(p)) {
      const xml = readFileSync(f, 'utf8');
      if (/<testsuites?[\s>]/.test(xml.slice(0, 4000))) add(parseJUnit(xml));
    }
  }
  return all;
}
