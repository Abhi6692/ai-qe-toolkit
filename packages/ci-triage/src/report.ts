import { Redactor } from '../../bug-writer/src/secrets.js';
import type { Cause } from './classify.js';
import type { Group, Triage } from './triage.js';

export const LABEL: Record<Cause, string> = { app: 'App', test: 'Test', environment: 'Environment', flaky: 'Flaky', unsure: 'Not sure' };
const NAME: Record<Cause, string> = { app: 'the app', test: 'the test', environment: 'the environment', flaky: 'flakiness', unsure: 'unsure' };
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

export function headline(t: Triage): string {
  if (t.failed === 0) return t.flaky ? `All tests passed in the end, but ${plural(t.flaky, 'test')} needed a retry` : `All ${plural(t.tests, 'test')} passed`;
  const n = t.groups.filter((g) => g.cause !== 'flaky').length;
  return `${t.failed} of ${plural(t.tests, 'test')} failed, for ${plural(n, 'likely reason')}`;
}
export const verdict = (g: Group): string => (g.between ? `${LABEL.unsure}: ${g.between.map((c) => NAME[c]).join(', ').replace(/, ([^,]*)$/, ' or $1')}` : LABEL[g.cause]);

/** Expected and received on one line, when the runner prints them apart. */
function evidence(g: Group): string {
  const pick = (re: RegExp): string | undefined => g.failures[0]!.body.match(re)?.[1]?.trim();
  const want = pick(/^\s*Expected(?: value| pattern| string| substring)?(?: to be)?:\s*(\S.*|\n\s*\S.*)$/m);
  const got = pick(/^\s*Received(?: value| string)?:\s*(\S.*|\n\s*\S.*)$/m);
  return want && got ? `Expected ${want}, received ${got}`.slice(0, 300) : /timeout/i.test(g.evidence) ? [g.evidence, pick(/^\s*- (waiting for (?:locator|getBy|get_by).*)$/m)].filter(Boolean).join(' ') : g.evidence;
}

/** Hides passwords, tokens and card numbers that ended up in the log. */
export function redact(t: Triage): Triage {
  const r = new Redactor();
  return { ...t, groups: t.groups.map((g) => ({ ...g, evidence: r.text(evidence(g)), why: r.text(g.why), failures: g.failures.map((f) => ({ ...f, name: r.text(f.name), message: r.text(f.message), body: '' })) })) };
}

const title = (f: Group['failures'][number]): string => (f.suite && f.suite !== 'pytest' && !f.name.startsWith(f.suite) ? `${f.suite} › ${f.name}` : f.name).replace(/\s+/g, ' ').slice(0, 160);

export function toText(t: Triage): string {
  const out = [headline(t), ''];
  t.groups.forEach((g, i) => {
    out.push(`${i + 1}. ${verdict(g)} (${plural(g.failures.length, 'test')})`, `   ${g.why}`, ...(g.evidence ? [`   > ${g.evidence}`] : []), `   Next: ${g.next}`);
    for (const f of g.failures.slice(0, 3)) out.push(`   - ${title(f)}`);
    if (g.failures.length > 3) out.push(`   - and ${g.failures.length - 3} more`);
    out.push('');
  });
  if (!t.compared && t.groups.some((g) => g.between)) out.push('Add --base <branch> to compare with the change. It settles most of the "not sure" ones.', '');
  return out.join('\n');
}

const cell = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/([\\`*_[\]|~#])/g, '\\$1').replace(/@/g, '@&#8203;').replace(/\s+/g, ' ');
const code = (s: string): string => { const fence = '`'.repeat(Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length)) + 1); return `${fence} ${s.replace(/\s+/g, ' ')} ${fence}`; };

export function toMarkdown(t: Triage): string {
  const out = [`### CI triage: ${headline(t)}`, ''];
  if (t.groups.length) {
    out.push('| # | Look at | Tests | Why |', '|---|---|---|---|');
    t.groups.forEach((g, i) => out.push(`| ${i + 1} | **${verdict(g)}** | ${g.failures.length} | ${cell(g.why)} |`));
    out.push('');
    t.groups.slice(0, 30).forEach((g, i) => {
      out.push(`<details><summary>${i + 1}. ${cell(g.why).replace(/\\(.)/g, '$1')}</summary>`, '', `**Next step:** ${cell(g.next)}`, '');
      if (g.evidence) out.push(`**From the log:** ${code(g.evidence)}`, '');
      out.push(...g.failures.slice(0, 20).map((f) => `- ${cell(title(f))}`));
      if (g.failures.length > 20) out.push(`- and ${g.failures.length - 20} more`);
      out.push('', '</details>', '');
    });
  }
  if (!t.compared && t.groups.some((g) => g.between)) out.push('Give the action a `base` branch to settle most of the "not sure" ones.', '');
  out.push('<sub>A first guess from the test report, not a final answer. [How often is it right?](https://github.com/Abhi6692/ai-qe-toolkit#how-accurate-is-the-triage)</sub>', '');
  return out.join('\n');
}
