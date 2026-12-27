import type { CaseResult, Result } from './run.js';

const MARK = { pass: 'PASS', fail: 'FAIL', open: 'NOT CHECKED' } as const;
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
export const summary = (r: Result): string => `${r.passed} of ${plural(r.total, 'case')} passed, ${r.failed} failed, ${r.open} not checked`;
const cut = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };
/** Why a case did not pass, each with the answer it is about. */
function reasons(c: CaseResult): { text: string; answer?: string }[] {
  const out: { text: string; answer?: string }[] = c.answers.flatMap((a, i) => (a.error ? [{ text: `${c.answers.length > 1 ? `run ${i + 1}: ` : ''}${a.error}` }] : []));
  for (const k of c.checks) if (k.status !== 'pass' && (c.status === 'open' || k.status === 'fail')) out.push({ text: `${k.run ? `run ${k.run}: ` : ''}${k.type}: ${k.why}`, ...(c.answers[(k.run ?? 1) - 1]?.output && k.type !== 'consistent' && { answer: c.answers[(k.run ?? 1) - 1]!.output }) });
  return out;
}

export function toText(r: Result): string {
  const out = [r.name, summary(r), ''], groups = new Map<string, CaseResult[]>();
  for (const c of r.cases) groups.set(c.category, [...(groups.get(c.category) ?? []), c]);
  for (const s of ['fail', 'open'] as const) for (const c of r.cases.filter((x) => x.status === s)) {
    out.push(`${MARK[s]}  ${c.id}`, `  asked:  ${cut(c.input, 150)}`);
    let last: string | undefined;
    for (const x of reasons(c)) { if (x.answer && x.answer !== last) out.push(`  answer: ${cut(x.answer, 200)}`); last = x.answer ?? last; out.push(`  why:    ${cut(x.text, 260)}`); }
    out.push('');
  }
  const wide = Math.max(...[...groups.keys()].map((k) => k.length));
  for (const [k, l] of groups) out.push(`${k.padEnd(wide)}  ${l.filter((c) => c.status === 'pass').length} of ${l.length} passed`);
  return `${out.join('\n')}\n`;
}

const md = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/([\\*_[\]|~`])/g, '\\$1');
const block = (x: string): string => { const f = '`'.repeat(Math.max(3, ...[...x.matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${f}\n${x}\n${f}`; };
export function toMarkdown(r: Result): string {
  const out = [`# Chatbot test report: ${md(r.name)}`, '', `${summary(r)}.`, ''];
  for (const [s, title] of [['fail', 'Failed'], ['open', 'Not checked'], ['pass', 'Passed']] as const) {
    const l = r.cases.filter((c) => c.status === s);
    if (!l.length) continue;
    out.push(`## ${title}`, '');
    if (s === 'pass') { out.push(...l.map((c) => `- ${md(c.id)}: ${md(cut(c.input, 120))}`), ''); continue; }
    for (const c of l) {
      out.push(`### ${md(c.id)}`, '', ...(c.description ? [md(c.description.trim()), ''] : []), `**Asked:** ${md(c.input)}`, '');
      for (const x of reasons(c)) { out.push(`**Why:** ${md(x.text)}`, ''); if (x.answer) out.push(block(x.answer), ''); }
      if (c.checks.some((k) => k.type === 'consistent' && k.status !== 'pass')) out.push(...c.answers.flatMap((a, i) => [`Answer ${i + 1}:`, '', block(a.output), '']));
    }
  }
  return out.join('\n');
}

const xml = (x: string): string => x.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function toJUnit(r: Result): string {
  return ['<?xml version="1.0" encoding="UTF-8"?>', `<testsuites><testsuite name="${xml(r.name)}" tests="${r.total}" failures="${r.failed}" skipped="${r.open}">`,
    ...r.cases.map((c) => {
      const why = reasons(c), open = `  <testcase classname="${xml(`${r.name}.${c.category}`)}" name="${xml(c.id)}" time="${(c.answers.reduce((n, a) => n + (a.latencyMs ?? 0), 0) / 1000).toFixed(3)}">`;
      const body = c.status === 'pass' ? '' : c.status === 'open' ? `<skipped message="${xml(`Not checked: ${why[0]?.text ?? ''}`)}"/>` : `<failure message="${xml(why[0]?.text ?? 'failed')}">${xml(`Asked: ${c.input}\n\n${why.map((x) => `${x.text}${x.answer ? `\nAnswer: ${x.answer}` : ''}`).join('\n\n')}`)}</failure>`;
      return `${open}${body}</testcase>`;
    }), '</testsuite></testsuites>', ''].join('\n');
}
