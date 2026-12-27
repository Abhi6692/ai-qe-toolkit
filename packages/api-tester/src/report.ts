import type { Finding, Kind, Level, Result } from './tester.js';

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
const HEAD: Record<Kind, string> = { bug: 'The API breaks its own spec', question: 'Check these: the API or the spec may be wrong', spec: 'Missing from the spec' };
const MARK: Record<Level, string> = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW' };

function summary(r: Result, total: number): string {
  const n = (k: Kind): number => r.findings.filter((f) => f.kind === k).length;
  return `Tested ${r.tested.length} of ${plural(total, 'operation')} with ${plural(r.requests, 'request')}: ${plural(n('bug'), 'bug')}, ${plural(n('question'), 'question')}, ${plural(n('spec'), 'gap')} in the spec`;
}

export function toText(title: string, r: Result, total: number): string {
  const out = [title, summary(r, total), ''];
  for (const kind of ['bug', 'question', 'spec'] as const) {
    const list = r.findings.filter((f) => f.kind === kind);
    if (!list.length) continue;
    out.push(HEAD[kind]);
    for (const f of list) {
      out.push(`  ${kind === 'bug' ? MARK[f.level].padEnd(9) : '?        '}${f.title}`);
      if (f.also.length) out.push(`           also: ${f.also.slice(0, 6).join('; ')}${f.also.length > 6 ? `; and ${f.also.length - 6} more` : ''}`);
      if (kind !== 'spec') out.push(`           got: ${f.actual.split('\n')[0]!.slice(0, 140)}`);
    }
    out.push('');
  }
  if (r.untested.length) out.push('Not tested', ...r.untested.map((u) => `  - ${u.op}: ${u.why}`), '');
  if (!r.findings.length) out.push(r.tested.length ? 'No problems found in what was tested.' : 'Nothing could be tested, so this says nothing about the API.', '');
  return out.join('\n');
}

const md = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/([\\*_[\]|~])/g, '\\$1');
const block = (x: string): string => { const fence = '`'.repeat(Math.max(3, ...[...x.matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${fence}\n${x}\n${fence}`; };

export function toMarkdown(title: string, r: Result, total: number): string {
  const out = [`# API test report: ${md(title)}`, '', `${summary(r, total)}.`, ''];
  let n = 0;
  for (const kind of ['bug', 'question', 'spec'] as const) {
    const list = r.findings.filter((f) => f.kind === kind);
    if (!list.length) continue;
    out.push(`## ${HEAD[kind]}`, '');
    for (const f of list) {
      out.push(`### ${++n}. ${md(f.title)}`, '', ...(kind === 'bug' ? [`**Severity:** ${f.level}`, ''] : []), `**Expected:** ${md(f.expected)}`, '', '**Actual:**', '', block(f.actual), '');
      if (f.also.length) out.push(`**Also:** ${f.also.map(md).join('; ')}`, '');
      out.push('**Try it:**', '', block(f.curl), '');
    }
  }
  if (r.untested.length) out.push('## Not tested', '', ...r.untested.map((u) => `- **${md(u.op)}**: ${md(u.why)}`), '');
  return out.join('\n');
}

const xml = (x: string): string => x.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** One test per operation, and it fails when that operation has a bug. */
export function toJUnit(title: string, r: Result, ops: string[]): string {
  const bugs = new Map<string, Finding[]>();
  for (const f of r.findings.filter((x) => x.kind === 'bug')) { const op = ops.filter((o) => f.title.startsWith(`${o} `) || f.title.includes(` after ${o} `)).sort((a, b) => b.length - a.length)[0] ?? 'The API'; bugs.set(op, [...(bugs.get(op) ?? []), f]); }
  const all = [...new Set([...ops, ...bugs.keys()])], skipped = all.filter((o) => !bugs.has(o) && !r.tested.includes(o));
  return [`<?xml version="1.0" encoding="UTF-8"?>`, `<testsuites><testsuite name="${xml(title)}" tests="${all.length}" failures="${bugs.size}" skipped="${skipped.length}">`,
    ...all.map((o) => { const f = bugs.get(o); return `  <testcase classname="${xml(title)}" name="${xml(o)}">${f ? `<failure message="${xml(f[0]!.title)}">${xml(f.map((x) => `${x.title}\nExpected: ${x.expected}\nActual: ${x.actual}\n${x.curl}`).join('\n\n'))}</failure>` : skipped.includes(o) ? `<skipped message="${xml(r.untested.find((u) => u.op === o)?.why ?? 'Not tested')}"/>` : ''}</testcase>`; }),
    '</testsuite></testsuites>', ''].join('\n');
}
