import type { Checked } from './check.js';
import type { Story } from './parse.js';
import type { Question } from './questions.js';
import type { Case, Rule } from './rules.js';

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
export const nameOf = (s: Story): string => `${s.key ? `${s.key} ` : ''}${s.title}`;

// --- terminal
export function planText(s: Story, rules: Rule[], qs: Question[], drafts: Case[]): string {
  const auto = new Set(drafts.flatMap((c) => c.covers));
  const out = [nameOf(s), `${plural(s.criteria.length, 'criterion').replace('criterions', 'criteria')}, ${plural(rules.length, 'rule')}, ${plural(drafts.length, 'test case')} from the text alone`, ''];
  if (qs.length) out.push('Ask first', ...qs.map((q) => `  ? ${q.about}: ${q.text}`), '');
  out.push('Rules', ...rules.map((r) => `  ${auto.has(r.id) ? '+' : '!'} ${r.id} ${r.text}`), '', `+ has a drafted test   ! needs one from you`, '');
  if (drafts.length) out.push('Drafted tests', ...drafts.map((c) => `  ${c.id} [${c.covers.join(', ')}] ${c.title}`), '');
  return out.join('\n');
}

export function checkText(s: Story, k: Checked): string {
  const done = k.coverage.filter((c) => c.cases.length && !c.missing.length).length;
  const gaps = k.findings.filter((f) => f.level === 'gap'), wait = k.findings.filter((f) => f.problem === 'waiting');
  const look = k.findings.filter((f) => f.level === 'check' && f.problem !== 'waiting');
  const out = [nameOf(s), `${plural(k.cases, 'test case')} fully cover ${done} of ${plural(k.coverage.length, 'rule')}`, ''];
  if (gaps.length) out.push('Gaps', ...gaps.map((f) => `  x ${f.where}: ${f.message}`), '');
  if (wait.length) out.push('Not tested yet', ...wait.map((f) => `  … ${f.where}: ${f.message}`), '');
  if (look.length) out.push('Worth a look', ...look.map((f) => `  ? ${f.where}: ${f.message}`), '');
  if (!k.findings.length) out.push('No gaps found.', '');
  return out.join('\n');
}

// --- files
const md = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/([\\`*_[\]|~])/g, '\\$1').replace(/\s*\n\s*/g, '<br>');

export function toMarkdown(s: Story, k: Checked, cases: Case[], qs: Question[]): string {
  const state = (c: Checked['coverage'][number]): string => (c.waiting ? '⏳ waiting for an answer' : !c.cases.length ? '❌ no test' : c.missing.length ? `⚠️ missing ${c.missing.join(', ')}` : '✅');
  const out = [`# Test design: ${md(nameOf(s))}`, '', `${plural(cases.length, 'test case')} for ${plural(k.coverage.length, 'rule')}.`, ''];
  if (qs.length) out.push('## Ask first', '', ...qs.map((q) => `- **${q.about}**: ${md(q.text)}`), '');
  out.push('## What is covered', '', '| Rule | What it says | Tests | Covered |', '|---|---|---|---|', ...k.coverage.map((c) => `| ${c.rule.id} | ${md(c.rule.text)} | ${c.cases.join(', ') || '-'} | ${md(state(c))} |`), '');
  const other = k.findings.filter((f) => !['rule-not-tested', 'limit-not-tested', 'waiting'].includes(f.problem));
  if (other.length) out.push('## Worth a look', '', ...other.map((f) => `- **${md(f.where)}**: ${md(f.message)}`), '');
  out.push('## Test cases', '');
  for (const c of cases) {
    out.push(`### ${md(c.id)}: ${md(c.title)}`, '', `${md(c.type)}, ${md(c.priority)}, covers ${c.covers.join(', ') || 'nothing'}`, '');
    if (c.preconditions.length) out.push(`**Before you start:** ${c.preconditions.map(md).join('; ')}`, '');
    out.push(...c.steps.map((x, i) => `${i + 1}. ${md(x)}`), '', `**Expected:** ${md(c.expected)}`, '');
  }
  return out.join('\n');
}

const line = (x: string): string => x.replace(/\s*\n\s*/g, ' ').trim();
const lower = (x: string): string => line(x).replace(/^(?!I\b)[A-Z](?=[a-z]|n?\s)/, (c) => c.toLowerCase());

export function toGherkin(s: Story, cases: Case[], waiting: Record<string, string> = {}): string {
  const out = [...Object.entries(waiting).map(([id, q]) => `# Waiting ${id}: ${line(q)}`), ...(s.key ? [`@${s.key}`] : []), `Feature: ${line(s.title)}`, ...(s.role ? [`  As a ${line(s.role)}`] : []), ...(s.want ? [`  I want to ${line(s.want)}`] : []), ...(s.benefit ? [`  So that ${line(s.benefit)}`] : [])];
  const steps = (word: string, items: string[]): string[] => items.map((x, i) => `    ${i ? 'And' : word} ${lower(x)}`);
  for (const c of cases) out.push('', `  ${[...c.covers, c.type, c.priority, c.id].filter(Boolean).map((t) => `@${t.replace(/\s+/g, '-')}`).join(' ')}`, `  Scenario: ${line(c.title)}`, ...steps('Given', c.preconditions), ...steps('When', c.steps), ...steps('Then', c.expected.split('\n').filter((x) => x.trim())));
  return `${out.join('\n')}\n`;
}

/** Cells that a spreadsheet would run as a formula get a leading apostrophe. */
const cell = (x: string): string => `"${(/^[=@\t]|^[+-](?![\d\s])/.test(x) ? `'${x}` : x).replace(/"/g, '""')}"`;
const csv = (rows: string[][]): string => `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
const LEVEL: Record<string, string> = { P1: 'High', P2: 'Medium', P3: 'Low' };

export const toTestRail = (s: Story, cases: Case[]): string => csv([
  ['Title', 'Section', 'Type', 'Priority', 'Preconditions', 'Steps', 'Expected Result', 'References'],
  ...cases.map((c) => [c.title, nameOf(s), c.type === 'security' ? 'Security' : c.type === 'non-functional' ? 'Performance' : 'Functional', LEVEL[c.priority] ?? c.priority, c.preconditions.join('\n'), c.steps.map((x, i) => `${i + 1}. ${x}`).join('\n'), c.expected, [s.key, ...c.covers].filter(Boolean).join(', ')]),
]);

export const toXray = (s: Story, cases: Case[]): string => csv([
  ['Test ID', 'Summary', 'Priority', 'Labels', 'Requirement', 'Precondition', 'Action', 'Expected Result'],
  ...cases.flatMap((c) => (c.steps.length ? c.steps : ['']).map((x, i, all) => [c.id, i ? '' : c.title, i ? '' : c.priority, i ? '' : [c.type, ...c.covers].join(' '), i ? '' : (s.key ?? ''), i ? '' : c.preconditions.join('; '), x, i === all.length - 1 ? c.expected : ''])),
]);
