import { words } from './text.js';

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALE: Record<string, number> = { hundred: 100, thousand: 1e3, k: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, million: 1e6, mn: 1e6, m: 1e6, crore: 1e7, crores: 1e7, cr: 1e7, billion: 1e9, bn: 1e9, b: 1e9, trillion: 1e12 };
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const UNIT = 'second|minute|hour|day|night|week|month|quarter|year|decade|century|percent|per cent|people|person|employee|member|user|customer|guest|item|time|rupee|dollar|euro|pound|cent|inr|usd|eur|gbp|mile|kilomet(?:re|er)|km|met(?:re|er)|feet|foot|inch|gram|kg|kilogram|lit(?:re|er)|gb|mb|tb|point|star|session|working|business|calendar|consecutive|paid';

export interface Num { value: number; kind: 'number' | 'time'; text: string; at: number; unit?: string }

const small = (w: string): number | undefined => {
  const parts = w.split(/[- ]/);
  if (parts.length === 2 && TENS[parts[0]!] && ONES.indexOf(parts[1]!) > 0) return TENS[parts[0]!]! + ONES.indexOf(parts[1]!);
  return TENS[w] ?? (ONES.includes(w) ? ONES.indexOf(w) : undefined);
};
const WORD = `(?:(?:${Object.keys(TENS).join('|')})(?:[- ](?:${ONES.slice(1, 10).join('|')}))?|${ONES.slice(1).join('|')})`;

/** The 1. 2. 3. of a list, "step 2" and "passage 3" count things. They don't claim anything. */
const withoutLabels = (s: string): string => s
  .replace(/^(\s*(?:[-*•>]\s*)?(?:\*\*)?)(\d{1,2})(?=[.):]\s|[.)]\*\*)/gm, (m, a: string, b: string) => a + ' '.repeat(b.length))
  .replace(/([:;,.]\s|\s\()(\d{1,2})(?=\)\s)/g, (m, a: string, b: string) => a + ' '.repeat(b.length))
  .replace(/\b(?:passages?|steps?|documents?|sources?|sections?|options?|parts?|points?|questions?|articles?|chapters?|figures?|tables?|numbers?|no\.)\s+#?\d+(?:(?:\s*(?:,|and|&|to|-|–)\s*(?:passage |step )?)\d+)*/gi, (m) => ' '.repeat(m.length))
  // COVID-19 and B-52 are names, &#160; is a space, and "out of 5" is only the scale
  .replace(/\b[A-Za-z]+-\d+\b(?!\s?%)|&#?\w+;|\bout of (?:5|10|100)(?:\.0)?\b|\b(?:in|within|under) \d+ words\b|\b\d+ words or (?:less|fewer)\b/gi, (m) => ' '.repeat(m.length))
  .replace(/\[\d+\]/g, (m) => ' '.repeat(m.length));

/**
 * Every number a text states: 50,000 and 50000 and "fifty thousand" are the same, and so are 5 PM and 17:00.
 * `all` also reads number words that have no unit after them ("one of the three"), which is right for a source, not for an answer.
 */
export function numbers(text: string, all = false): Num[] {
  let s = all ? text.replace(/&#?\w+;/g, (m) => ' '.repeat(m.length)) : withoutLabels(text);
  const out: Num[] = [];
  const take = (re: RegExp, make: (m: RegExpExecArray) => Omit<Num, 'text' | 'at'> | undefined): void => {
    s = s.replace(re, (...a) => {
      const hasGroups = typeof a.at(-1) === 'object', at = a.at(hasGroups ? -3 : -2) as number, m = a.slice(0, hasGroups ? -3 : -2) as unknown as RegExpExecArray, n = make(m);
      if (!n) return a[0] as string;
      const lead = (a[0] as string).length - (a[0] as string).trimStart().length;
      out.push({ ...n, text: (a[0] as string).trim(), at: at + lead });
      return ' '.repeat((a[0] as string).length);
    });
  };
  const clock = (h: string, m: string | undefined, half: string | undefined): Num['value'] | undefined => {
    let hour = Number(h); const min = Number(m ?? 0);
    if (hour > 24 || min > 59) return undefined;
    if (/^p/i.test(half ?? '') && hour < 12) hour += 12;
    if (/^a/i.test(half ?? '') && hour === 12) hour = 0;
    return (hour % 24) * 60 + min;
  };
  // 9-5 PM, 9 AM, 9:00, 17:0
  take(/\b(\d{1,2})(?=\s*(?:-|–|to|until|and)\s*\d{1,2}(?::\d{1,2})?\s*[ap]\.?m\b)/gi, (m) => { const v = clock(m[1]!, undefined, undefined); return v === undefined ? undefined : { value: v, kind: 'time' }; });
  take(/\b(\d{1,2})(?:[:.](\d{1,2}))?\s*([ap])(?:\.\s?m\.?|m\b)/gi, (m) => { const v = clock(m[1]!, m[2], m[3]); return v === undefined ? undefined : { value: v, kind: 'time' }; });
  take(/\b(\d{1,2}):(\d{1,2})(?::\d{2})?\b(?!:)/g, (m) => { const v = clock(m[1]!, m[2], undefined); return v === undefined ? undefined : { value: v, kind: 'time' }; });
  take(/\b(noon|midday|midnight)\b/gi, (m) => ({ value: /mid(?!day)/i.test(m[1]!) ? 0 : 720, kind: 'time' }));
  // 2015-03-20 is three numbers
  s = s.replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, '$1 $2 $3').replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/g, '$1 $2 $3');
  const scaled = `(?:\\s?(k|mn?|bn?|cr)\\b(?![.\\w'])|\\s(hundred|thousand|lakhs?|lac|million|crores?|billion|trillion)\\b)?`;
  take(new RegExp(`(?<![\\w.])(\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)${scaled}(?:st|nd|rd|th)?(?![\\d])`, 'gi'), (m) => ({ value: Number(m[1]!.replace(/,/g, '')) * (SCALE[(m[2] ?? m[3] ?? '').toLowerCase()] ?? 1), kind: 'number' }));
  // ₹50, 24hrs, B12, 3x
  take(/(\d+(?:\.\d+)?)/g, (m) => ({ value: Number(m[1]), kind: 'number' }));
  const after = all ? '' : `(?=[- ](?:\\w+[- ])?(?:${UNIT})s?\\b)`;
  take(new RegExp(`\\b(${WORD}|an?)[- ](hundred|thousand|lakh|million|crore|billion|trillion)(?:(?: and)?[- ](${WORD}))?\\b`, 'gi'), (m) => ({ value: (/^an?$/i.test(m[1]!) ? 1 : small(m[1]!.toLowerCase())!) * SCALE[m[2]!.toLowerCase()]! + (m[3] ? small(m[3].toLowerCase())! : 0), kind: 'number' }));
  take(new RegExp(`\\b(${WORD})\\b${after}`, 'gi'), (m) => { const v = small(m[1]!.toLowerCase()); return v === undefined || (!all && v === 1) ? undefined : { value: v, kind: 'number' }; });
  if (all) {
    take(new RegExp(`\\b(${Object.keys(ORDINAL).join('|')})\\b`, 'gi'), (m) => ({ value: ORDINAL[m[1]!.toLowerCase()]!, kind: 'number' }));
    take(/\b(half|twice|double|couple|pair|both|dozen|once|single|quarter)\b/gi, (m) => ({ value: ({ half: 0.5, twice: 2, double: 2, couple: 2, pair: 2, both: 2, dozen: 12, once: 1, single: 1, quarter: 0.25 } as Record<string, number>)[m[1]!.toLowerCase()]!, kind: 'number' }));
  }
  for (const n of out) if (n.kind === 'number') { const u = text.slice(n.at + n.text.length).match(/^\s?(%|[- ]?[\p{L}]+)/u)?.[1]?.trim(); if (u) n.unit = u === '%' ? 'percent' : words(u)[0]; }
  return out.sort((a, b) => a.at - b.at);
}

const close = (a: number, b: number): boolean => Math.abs(a - b) <= Math.abs(b) * 1e-9 + 1e-9;
/** Is this number in the source? 5:00 without AM or PM may be either. */
export function supported(n: Num, source: Num[], answer = ''): boolean {
  if (n.kind === 'time') {
    const clear = /[ap]\.?\s?m/i.test(n.text), same = (v: number): boolean => v === n.value || (!clear && (v + 720) % 1440 === n.value);
    return source.some((x) => (x.kind === 'time' ? same(x.value) || (!/[ap]\.?\s?m/i.test(x.text) && x.value < 720 && (x.value + 720) % 1440 === n.value) : Number.isInteger(x.value) && x.value <= 24 && same((x.value % 24) * 60)));
  }
  if (source.some((x) => (x.kind === 'number' ? close(n.value, x.value) : n.value <= 24 && x.value % 60 === 0 && [x.value / 60, (x.value / 60 + 12) % 24, x.value / 60 - 12].includes(n.value)))) return true;
  // "nearly 4,000" for 3,987, but only when the answer says that it rounds
  const before = answer.slice(Math.max(0, n.at - 22), n.at).toLowerCase();
  return /\b(about|around|approximately|roughly|nearly|almost|over|more than|under|less than|some|close to|up to)\s*[$₹€£]?\s*$/.test(before) && n.value >= 10 && source.some((x) => x.kind === 'number' && Math.abs(x.value - n.value) <= n.value * 0.1);
}

/** The words around a place in the text: its sentence, and the heading above it. */
function around(text: string, at: number): Set<string> {
  const start = Math.max(text.lastIndexOf('\n', at - 1), ...['. ', '? ', '! '].map((x) => text.lastIndexOf(x, at - 1))), end = text.slice(at).search(/[.!?]\s|\n/);
  const head = [...text.slice(0, at).matchAll(/^#{1,6}\s+(.+)$/gm)].at(-1)?.[1] ?? '';
  return new Set(words(`${head} ${text.slice(start + 1, end < 0 ? undefined : at + end)}`));
}
const PLAIN = new Set([...UNIT.replace(/\([^)]*\)/g, '').split('|'), ...'get have has had do does can may must also only after before between about over per each every all any no not you your our we i he she his her their who which what when more less than up'.split(' ')]);
/** Every place in the source that has this number is about something else. */
export function elsewhere(n: Num, answer: string, source: string, src: Num[]): string | undefined {
  const mine = [...around(answer, n.at)].filter((w) => !PLAIN.has(w) && !/\d/.test(w));
  if (!mine.length) return undefined;
  const places = src.filter((x) => supported(n, [x], answer));
  if (!places.length || places.some((x) => { const there = around(source, x.at); return mine.some((w) => there.has(w)); })) return undefined;
  const at = places[0]!.at;
  return source.slice(Math.max(source.lastIndexOf('\n', at), source.lastIndexOf('. ', at)) + 1).split(/(?<=[.!?])\s|\n/)[0]!.trim();
}

/** The numbers in an answer that the source does not contain. */
export function unsupported(answer: string, source: string): Num[] {
  const src = numbers(source, true), mine = numbers(answer), everyDay = new Set(source.toLowerCase().match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day/g)).size === 7;
  const ok = (n: Num): boolean => supported(n, src, answer);
  return mine.filter((n) => {
    if (ok(n)) return false;
    if (n.value === 7 && everyDay && /^[- ]days?\b/i.test(answer.slice(n.at + n.text.length))) return false;
    // 165°F (74°C): the same temperature twice
    const scale = answer.slice(n.at + n.text.length).match(/^\s?(?:°|degrees )\s?([CF])/i)?.[1]?.toUpperCase();
    if (scale) { const other = scale === 'C' ? n.value * 1.8 + 32 : (n.value - 32) / 1.8; return !mine.some((x) => x !== n && Math.abs(x.value - other) <= 3 && ok(x)); }
    return true;
  });
}
