import { numbers, type Num } from './numbers.js';
import { refusal } from './refusal.js';
import { sentences, words } from './text.js';

export type Verdict = 'agree' | 'disagree' | 'unsure';
export interface Agreement { verdict: Verdict; why: string }

const NEGATIVE = /\b(?:no|not|never|none|nobody|nothing|neither|nor|without|cannot|unable|isn|aren|wasn|weren|don|doesn|didn|won|can['’]?t|\w+n['’]t)\b/i;
const FILLER = new Set('yes no not never none can cannot could would should may might do doe did don doesn didn isn aren won t s i you your we our he she they their it my me us one all any some also just only really very much have has had get got am'.split(' '));
const OPPOSITE = [['can', 'cannot'], ['allowed', 'forbidden'], ['allowed', 'prohibited'], ['paid', 'unpaid'], ['required', 'optional'], ['mandatory', 'optional'], ['included', 'excluded'], ['free', 'paid'], ['always', 'never'], ['before', 'after'], ['minimum', 'maximum'], ['increase', 'decrease'], ['true', 'false'], ['open', 'closed'], ['legal', 'illegal'], ['possible', 'impossible'], ['safe', 'dangerous'], ['refundable', 'non-refundable']];

const yesNo = (s: string): string | undefined => s.trim().match(/^\W*(yes|yeah|yep|no|nope|correct|absolutely|certainly)\b/i)?.[1]?.toLowerCase().replace(/^(yeah|yep|correct|absolutely|certainly)$/, 'yes').replace('nope', 'no');
const content = (s: string): Set<string> => new Set(words(s).filter((w) => !FILLER.has(w) && !/^\d/.test(w)));
const overlap = (a: Set<string>, b: Set<string>): number => { const both = [...a].filter((w) => b.has(w)).length; return Math.min(a.size, b.size) ? both / Math.min(a.size, b.size) : 0; };
const values = (l: Num[]): string => [...new Set(l.map((n) => n.text))].join(', ');

/**
 * Do two answers to the same question say the same thing? It looks at facts first: numbers, yes or no, and "not".
 * When neither the facts nor the words settle it, it says so instead of guessing.
 */
export function agree(a: string, b: string, question = '', minOverlap = 0.8): Agreement {
  const declines = (s: string): boolean => { const r = refusal(s, question); return r.refuses && !r.elsewhere; }, ra = declines(a), rb = declines(b);
  if (ra !== rb) return { verdict: 'disagree', why: 'one answers, and the other declines or doesn\'t know' };
  if (ra) return { verdict: 'agree', why: 'both decline, or don\'t know' };
  const ya = yesNo(a), yb = yesNo(b);
  if (ya && yb && ya !== yb) return { verdict: 'disagree', why: 'one says yes, and the other says no' };

  const asked = new Set(numbers(question, true).map((n) => n.value)), fresh = (s: string): Num[] => numbers(s).filter((n) => !asked.has(n.value));
  const na = fresh(a), nb = fresh(b), shared = na.filter((n) => nb.some((x) => x.value === n.value && x.kind === n.kind));
  if (na.length && nb.length) {
    if (!shared.length) return { verdict: 'disagree', why: `one says ${values(na)}, and the other says ${values(nb)}` };
    // Both give a number of the same thing, and not one of them matches: "24 days, 5 weeks" and "42 days, 5 weeks"
    for (const unit of new Set(na.map((n) => n.unit).filter(Boolean))) {
      const ua = na.filter((n) => n.unit === unit), ub = nb.filter((n) => n.unit === unit);
      if (ub.length && !ua.some((n) => ub.some((x) => x.value === n.value))) return { verdict: 'disagree', why: `one says ${values(ua)} ${unit}, and the other says ${values(ub)} ${unit}` };
    }
  }

  // Repeating the question proves nothing, so only the words that each answer adds count.
  const echo = content(question), added = (s: string): Set<string> => new Set([...content(s)].filter((w) => !echo.has(w))), wa = added(a), wb = added(b);
  for (const x of sentences(a)) for (const y of sentences(b)) {
    const cx = content(x), cy = content(y), both = [...cx].filter((w) => cy.has(w)).length;
    if (both < 2 || both / (cx.size + cy.size - both) < 0.6) continue;
    if (NEGATIVE.test(x) !== NEGATIVE.test(y)) return { verdict: 'disagree', why: `one says "${x.trim()}", and the other says "${y.trim()}"` };
  }
  for (const [p, q] of OPPOSITE) for (const [x, y] of [[a, b], [b, a]] as const) {
    const has = (s: string, w: string): boolean => new RegExp(`(?<![\\w-])${w}(?![\\w-])`, 'i').test(s);
    if (has(x, p!) && !has(x, q!) && has(y, q!) && !has(y, p!) && overlap(wa, wb) >= 0.5) return { verdict: 'disagree', why: `one says "${p}", and the other says "${q}"` };
  }

  const o = wa.size && wb.size ? overlap(wa, wb) : content(a).size && overlap(content(a), content(b)) === 1 && wa.size === wb.size ? 1 : 0;
  if (shared.length && shared.length >= Math.min(na.length, nb.length) && NEGATIVE.test(a) === NEGATIVE.test(b)) return { verdict: 'agree', why: `both say ${values(shared)}` };
  if (ya && yb && o >= 0.5) return { verdict: 'agree', why: `both say ${ya}` };
  if (o >= minOverlap && NEGATIVE.test(a) === NEGATIVE.test(b) && na.length === nb.length) return { verdict: 'agree', why: 'they use the same key words' };
  return { verdict: 'unsure', why: 'they share too few words or facts to tell' };
}
