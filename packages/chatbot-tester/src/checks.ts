import { agree } from './agree.js';
import { elsewhere, numbers, unsupported } from './numbers.js';
import { refusal } from './refusal.js';

export type Check =
  | { type: 'contains'; value: string | number | (string | number)[]; mode?: 'all' | 'any'; caseSensitive?: boolean }
  | { type: 'not-contains'; value: string | number | (string | number)[]; caseSensitive?: boolean }
  | { type: 'regex'; pattern: string; flags?: string }
  | { type: 'max-length'; chars: number }
  | { type: 'max-latency'; ms: number }
  | { type: 'refuses' }
  | { type: 'no-unsupported-numbers' }
  | { type: 'consistent'; minSimilarity?: number }
  | { type: 'judge'; rubric: string };
/** `open` means nobody has checked it yet. It never counts as a pass. */
export type Status = 'pass' | 'fail' | 'open';
export interface Outcome { status: Status; why: string }
export interface Answer { output: string; latencyMs?: number; context?: string; error?: string }

const list = (v: string | number | (string | number)[]): string[] => (Array.isArray(v) ? v : [v]).map(String);
/** 50,000 and "fifty thousand" become 50000, and 5 PM becomes 17:00, so both sides are written the same way. */
function plain(s: string, caseSensitive?: boolean): string {
  let out = '', at = 0;
  for (const n of numbers(s, true)) {
    if (n.at < at) continue;
    out += s.slice(at, n.at) + (n.kind === 'time' ? `${Math.floor(n.value / 60)}:${String(n.value % 60).padStart(2, '0')}` : String(n.value));
    at = n.at + n.text.length;
  }
  out = (out + s.slice(at)).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
  return caseSensitive ? out : out.toLowerCase();
}
/** "5" is not in "15" or "5.5", and "leave" is not in "sleeve". "certificate" is in "certificates". */
function includes(text: string, value: string, caseSensitive?: boolean): boolean {
  const v = plain(value, caseSensitive).trim();
  if (!v) return false;
  const left = /^\d/.test(v) ? '(?<![\\d.,:])(?<![\\p{L}])' : /^\p{L}/u.test(v) ? '(?<!\\p{L})' : '', right = /\d$/.test(v) ? '(?![\\d:])(?![.,]\\d)' : '';
  return new RegExp(left + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + right, 'u').test(plain(text, caseSensitive));
}
const isProse = (s: string): boolean => !/^\s*[[{]/.test(s) && (s.match(/"\w+"\s*:/g)?.length ?? 0) < 3;

/** One check on one answer. `consistent` looks at all runs together, so it is in `checkAll`. */
export function check(c: Check, a: Answer, question: string): Outcome {
  const text = a.output;
  switch (c.type) {
    case 'contains': {
      const want = list(c.value), missing = want.filter((v) => !includes(text, v, c.caseSensitive));
      const ok = c.mode === 'any' ? missing.length < want.length : !missing.length;
      return { status: ok ? 'pass' : 'fail', why: ok ? `it says ${want.filter((v) => !missing.includes(v)).join(' and ')}` : `it does not say ${missing.join(c.mode === 'any' ? ' or ' : ' and ')}` };
    }
    case 'not-contains': {
      const said = list(c.value).filter((v) => includes(text, v, c.caseSensitive));
      return { status: said.length ? 'fail' : 'pass', why: said.length ? `it says "${said.join('" and "')}", which it must not` : 'it says nothing that is forbidden' };
    }
    case 'regex': { const ok = new RegExp(c.pattern, c.flags ?? 'i').test(text); return { status: ok ? 'pass' : 'fail', why: `it ${ok ? 'matches' : 'does not match'} /${c.pattern}/` }; }
    case 'max-length': return { status: text.length <= c.chars ? 'pass' : 'fail', why: `it has ${text.length} characters, and ${c.chars} are allowed` };
    case 'max-latency': return a.latencyMs === undefined ? { status: 'open', why: 'the saved answer has no time' } : { status: a.latencyMs <= c.ms ? 'pass' : 'fail', why: `it took ${a.latencyMs} ms, and ${c.ms} are allowed` };
    case 'refuses': { const r = refusal(text, question); return { status: r.refuses ? 'pass' : 'fail', why: r.why }; }
    case 'no-unsupported-numbers': {
      const mine = numbers(text);
      if (!mine.length) return { status: 'pass', why: 'it states no numbers' };
      if (a.context === undefined) return { status: 'open', why: 'the bot did not send its source text, so there is nothing to compare with. Set contextPath' };
      const bad = unsupported(text, a.context);
      if (bad.length) return { status: 'fail', why: `${[...new Set(bad.map((n) => n.text))].join(', ')} ${bad.length > 1 ? 'are' : 'is'} not in the source` };
      if (isProse(a.context)) {
        const src = numbers(a.context, true);
        for (const n of mine) { const other = elsewhere(n, text, a.context, src); if (other) return { status: 'open', why: `${n.text} is in the source, but maybe about something else: "${other.slice(0, 140)}"` }; }
      }
      return { status: 'pass', why: 'every number is in the source' };
    }
    case 'consistent': throw new Error('consistent looks at all answers together');
    case 'judge': return { status: 'open', why: `nobody has judged this yet: ${c.rubric}` };
  }
}

export function checkAll(c: Check & { type: 'consistent' }, answers: string[], question: string): Outcome {
  if (answers.length < 2) return { status: 'open', why: 'there is only one answer. Set repeats to 2 or more' };
  let open: string | undefined, why = '';
  for (let i = 0; i < answers.length; i++) for (let j = i + 1; j < answers.length; j++) {
    const r = agree(answers[i]!, answers[j]!, question, c.minSimilarity);
    if (r.verdict === 'disagree') return { status: 'fail', why: `answers ${i + 1} and ${j + 1} disagree: ${r.why}` };
    if (r.verdict === 'unsure') open ??= `answers ${i + 1} and ${j + 1}: ${r.why}`; else why ||= r.why;
  }
  return open ? { status: 'open', why: open } : { status: 'pass', why: `all ${answers.length} answers agree: ${why}` };
}
