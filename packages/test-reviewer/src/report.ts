import { short } from './review.js';
import type { Finding, MutationResult, Severity } from './types.js';

export interface Result {
  files: number;
  tests: number;
  findings: Finding[];
  unreadable: string[];
  mutation?: MutationResult;
}

export const count = (r: Result, s: Severity): number => r.findings.filter((f) => f.severity === s).length;
const flagged = (r: Result): number => new Set(r.findings.filter((f) => f.severity !== 'info' && f.test).map((f) => `${f.file}|${f.test}`)).size;
const s = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const oneLine = (x: string): string => short(x, 60);

export function toText(r: Result, color: boolean): string {
  const paint = (code: number, t: string): string => (color ? `\x1b[${code}m${t}\x1b[0m` : t);
  const mark: Record<Severity, string> = { error: paint(31, '✘ error  '), warning: paint(33, '▲ warning'), info: paint(36, '· info   ') };
  const out: string[] = [];
  let file = '';
  for (const f of r.findings) {
    if (f.file !== file) out.push('', paint(1, (file = f.file)));
    out.push(`  ${mark[f.severity]} line ${f.line}  ${paint(1, f.rule)}${f.test ? `  "${short(f.test, 80)}"` : ''}`, `             ${f.message}`, `             ${paint(2, `Fix: ${f.fix}`)}`);
  }
  out.push('', paint(1, `${s(r.tests, 'test')} in ${s(r.files, 'file')}: ${flagged(r)} flagged`) + `  (${s(count(r, 'error'), 'error')}, ${s(count(r, 'warning'), 'warning')}, ${count(r, 'info')} info)`);
  if (r.mutation) {
    const m = r.mutation;
    out.push('', paint(1, `Mutation score: ${m.score.toFixed(1)}%`) + `  (tests caught ${m.detected} of ${m.valid} planted bugs)`);
    for (const x of m.survivors.slice(0, 15)) out.push(`  missed  ${x.file}:${x.line}  ${oneLine(x.original)}  →  ${oneLine(x.replacement)}${x.covered ? '' : '  (code never run)'}`);
    if (m.survivors.length > 15) out.push(`  … and ${m.survivors.length - 15} more`);
  }
  for (const u of r.unreadable) out.push(`Could not read ${u}`);
  return out.slice(out[0] === '' ? 1 : 0).join('\n');
}

export function toMarkdown(r: Result): string {
  const cell = (x: string): string => x.replace(/\|/g, '\\|').replace(/\s+/g, ' ').replace(/</g, '&lt;');
  const code = (x: string): string => `\`${oneLine(x).replace(/`/g, "'").replace(/\|/g, '\\|')}\``;
  const out = [`### Test review: ${flagged(r)} of ${s(r.tests, 'test')} flagged`, ''];
  if (r.findings.length === 0) out.push('No problems found by the static checks.');
  else {
    out.push('| | Where | Rule | Problem | Fix |', '|---|---|---|---|---|');
    const icon = { error: '🔴', warning: '🟠', info: '🔵' };
    for (const f of r.findings) out.push(`| ${icon[f.severity]} | ${cell(f.file)}:${f.line}${f.test ? `<br>${cell(short(f.test, 90))}` : ''} | ${f.rule} | ${cell(f.message)} | ${cell(f.fix)} |`);
  }
  if (r.mutation) {
    const m = r.mutation;
    out.push('', `### Mutation score: ${m.score.toFixed(1)}%`, '', `The tests caught ${m.detected} of ${m.valid} planted bugs.`);
    if (m.survivors.length) {
      out.push('', '| Missed bug | Original | Changed to |', '|---|---|---|');
      for (const x of m.survivors.slice(0, 30)) out.push(`| ${cell(x.file)}:${x.line}${x.covered ? '' : ' (never run)'} | ${code(x.original)} | ${code(x.replacement)} |`);
      if (m.survivors.length > 30) out.push('', `… and ${m.survivors.length - 30} more.`);
    }
  }
  if (r.unreadable.length) out.push('', `Could not read: ${r.unreadable.map(cell).join(', ')}`);
  return out.join('\n');
}

/** GitHub Actions annotations, shown inline on the pull request. */
export function toGithub(r: Result): string {
  const data = (x: string): string => x.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const prop = (x: string): string => data(x).replace(/:/g, '%3A').replace(/,/g, '%2C');
  const level = { error: 'error', warning: 'warning', info: 'notice' };
  return r.findings.map((f) => `::${level[f.severity]} file=${prop(f.file)},line=${f.line},title=${prop(f.rule)}::${data(`${f.message} ${f.fix}`)}`).join('\n');
}
