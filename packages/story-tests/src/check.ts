import { type Limit, edges } from './limits.js';
import type { Story } from './parse.js';
import { type Case, type Rule, allRules } from './rules.js';

export type Problem = 'rule-not-tested' | 'limit-not-tested' | 'only-happy-path' | 'unknown-rule' | 'which-rule' | 'not-in-story' | 'no-clear-result' | 'no-steps' | 'duplicate' | 'waiting';
export interface Finding { problem: Problem; level: 'gap' | 'check'; where: string; message: string }
export interface Coverage { rule: Rule; cases: string[]; missing: string[]; waiting?: string }
export interface Checked { coverage: Coverage[]; findings: Finding[]; cases: number }

const VAGUE_RESULT = /^(?:it |the (?:system|app|application|page|user|feature|result|output)s? )?(?:(?:should |must |will )?(?:works?|behaves?|functions?|is|are|be|happens?|succeeds?|passes)\s*)?(?:(?:as )?(?:expected|intended|designed|required|specified)|correct(?:ly)?|proper(?:ly)?|fine|ok(?:ay)?|success(?:ful(?:ly)?)?|appropriate(?:ly)?|valid|handled (?:correctly|gracefully|properly|appropriately))?[.!]?$/i;
const NUMBER = /(?<![\w.,/:#-])(?:₹|\$|€|£|Rs\.?\s?)?(\d[\d,]*(?:\.\d+)?)(?![\w/:]|[.,-]\d)/g;
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];

function numbers(text: string): Set<number> {
  const out = new Set([...text.matchAll(NUMBER)].map((m) => Number(m[1]!.replace(/,/g, ''))));
  // "10MB", "30min" and "6-digit" as well as "10 MB".
  for (const m of text.matchAll(/(?<![\w.,/:#])(\d[\d,]*(?:\.\d+)?)-?(?:[KMGT]i?B|ms|s|sec|min|h|hrs?|d|px|kg|km|cm|mm|chars?|characters?|digits?|%)\b/gi)) out.add(Number(m[1]!.replace(/,/g, '')));
  for (const m of text.matchAll(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi)) out.add(WORDS.indexOf(m[1]!.toLowerCase()));
  // "The 6th attempt", "the sixth attempt"
  for (const m of text.matchAll(/\b(\d+)(?:st|nd|rd|th)\b/gi)) out.add(Number(m[1]));
  ORDINALS.forEach((w, i) => { if (new RegExp(`\\b${w}\\b`, 'i').test(text)) out.add(i + 1); });
  if (/\bonce\b/i.test(text)) out.add(1);
  if (/\b(twice|again|another)\b/i.test(text)) out.add(2);
  if (/\b(empty|blank)\b/i.test(text)) out.add(0);
  return out;
}
/** Typed values count too: a 13-letter code tests "13 characters". */
const typed = (text: string): Set<number> => new Set([...text.matchAll(/["“'`]([^"”'`]{1,400})["”'`]/g)].map((m) => [...m[1]!].length));

const wordsOf = (c: Case): string => [c.title, ...c.preconditions, ...c.steps, c.expected].join('\n');

/** Which edges of a limit no case touches. */
function missingEdges(l: Limit, cases: Case[]): string[] {
  const smooth = l.kind === 'time' || /^[KMGT]i?B$/i.test(l.unit);
  return edges(l).filter((e) => {
    const bound = e.which === 'below' || e.which === 'min' ? l.min! : l.max!;
    return !cases.some((c) => {
      const text = wordsOf(c);
      const n = numbers(text);
      if (!smooth) return n.has(e.value) || (l.kind === 'length' && typed(text).has(e.value));
      // There is no next value for time and size, so look at which side of the limit the case is on.
      const inside = e.which === 'min' || e.which === 'max';
      const near = [...n].some((x) => (e.which === 'below' || e.which === 'max' ? x < bound && x >= bound * 0.5 : x > bound && x <= bound * 2));
      const says = n.has(bound) && (e.which === 'below' || e.which === 'max' ? /\b(just under|just before|under|before|within|less than|below|still)\b/i : /\b(just over|just after|after|over|more than|above|past|later|expired|beyond)\b/i).test(text);
      return near || says || (n.has(bound) && inside && /\bexactly\b/i.test(text));
    });
  }).map((e) => e.label);
}

/** `waiting` holds rules nobody can test yet, with the question that has to be answered first. */
export function check(story: Story, cases: Case[], waiting: Record<string, string> = {}): Checked {
  const rules = allRules(story);
  const byId = new Map(rules.map((r) => [r.id, r]));
  const findings: Finding[] = [];
  const add = (problem: Problem, level: Finding['level'], where: string, message: string): void => { findings.push({ problem, level, where, message }); };

  // Cases that point to a whole criterion, although it holds several rules.
  const unclear = new Map<string, string[]>();
  const covering = new Map<string, Case[]>(rules.map((r) => [r.id, []]));
  for (const c of cases) {
    for (const ref of new Set(c.covers)) {
      if (byId.has(ref)) { covering.get(ref)!.push(c); continue; }
      const inside = rules.filter((r) => r.criterion === ref);
      if (inside.length === 1) covering.get(inside[0]!.id)!.push(c);
      else if (inside.length > 1) unclear.set(ref, [...(unclear.get(ref) ?? []), c.id]);
      else add('unknown-rule', 'gap', c.id, `Points to ${ref}, which is not in the story.`);
    }
    if (c.covers.length === 0) add('unknown-rule', 'gap', c.id, 'Is not linked to any rule in the story.');
    if (c.steps.length === 0) add('no-steps', 'gap', c.id, 'Has no steps.');
    if (VAGUE_RESULT.test(c.expected.trim())) add('no-clear-result', 'gap', c.id, c.expected.trim() ? `"${c.expected.trim()}" cannot fail. Say what the user sees.` : 'Has no expected result.');
  }

  for (const [ref, ids] of unclear) {
    const inside = rules.filter((r) => r.criterion === ref);
    add('which-rule', 'gap', ref, `Holds ${inside.length} rules, and ${ids.join(', ')} only ${ids.length === 1 ? 'says' : 'say'} "${ref}". Which of these are tested? ${inside.map((r) => `${r.id} ${r.text}`).join(' / ')}`);
  }

  const coverage = rules.map((rule): Coverage => {
    const own = covering.get(rule.id)!;
    const missing = own.length ? rule.limits.flatMap((l) => missingEdges(l, own)) : [];
    if (!own.length && waiting[rule.id]) {
      add('waiting', 'check', rule.id, `Waiting for an answer: ${waiting[rule.id]}`);
      return { rule, cases: [], missing: [], waiting: waiting[rule.id]! };
    }
    if (!own.length && unclear.has(rule.criterion)) { /* reported once above */ }
    else if (!own.length) add('rule-not-tested', 'gap', rule.id, `No test for: ${rule.text}`);
    else if (missing.length) add('limit-not-tested', 'gap', rule.id, `Not tested: ${missing.join(', ')}. The rule: ${rule.text}`);
    return { rule, cases: own.map((c) => c.id), missing };
  });
  if (cases.length && cases.every((c) => c.type === 'positive')) add('only-happy-path', 'check', 'All tests', 'Every test is a happy path. What happens when something goes wrong?');

  // --- Numbers nobody asked for: often a requirement that was made up
  const known = numbers([story.title, story.want ?? '', story.benefit ?? '', ...story.criteria.map((c) => c.text)].join('\n'));
  const ends = rules.flatMap((r) => r.limits);
  for (const l of ends) for (const e of edges(l)) known.add(e.value);
  for (const c of cases) {
    // Only the expected result states a rule. Steps are free to use any test data.
    const extra = [...numbers(c.expected.replace(/["“][^"”]*["”]/g, ''))].filter((n) => n > 2 && !known.has(n) && !numbers([...c.preconditions, ...c.steps].join('\n')).has(n));
    if (extra.length) add('not-in-story', 'check', c.id, `Expects ${extra.join(', ')}, a number the story does not mention. Ask, or take it out.`);
  }

  for (const id of Object.keys(waiting)) if (!byId.has(id)) add('unknown-rule', 'gap', id, 'Is marked as waiting, but is not in the story.');

  const seen = new Map<string, string>();
  for (const c of cases) {
    const key = [...c.preconditions, ...c.steps, c.expected].map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).join('|');
    const twin = seen.get(key);
    if (twin && c.steps.length) add('duplicate', 'check', c.id, `Same steps and result as ${twin}.`);
    else seen.set(key, c.id);
  }
  findings.sort((a, b) => Number(a.level === 'check') - Number(b.level === 'check'));
  return { coverage, findings, cases: cases.length };
}
