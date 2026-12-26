/** A limit written in plain English. min and max are the smallest and largest allowed values. */
export interface Limit {
  kind: 'length' | 'count' | 'value' | 'time' | 'attempts';
  min?: number;
  max?: number;
  /** The number itself is not allowed: "under 5 MB". Only for sizes and times, where there is no next whole value. */
  open?: boolean;
  /** What is counted: characters, tags, minutes... */
  unit: string;
  /** Currency sign, or % after the number. */
  sign: string;
  /** Digits after the point, so that the next value up or down is right. */
  decimals: number;
  text: string;
  index: number;
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, once: 1, twice: 2 };
const N = String.raw`(?:(?<=^|[\s:([])[-−])?(?:(?:₹|\$|€|£|Rs\.?|INR|USD|EUR)\s?)?(?:\d[\d,]*(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b\s?%?`;
// A number that is part of a name, date, version, address or code is not a limit.
const L = String.raw`(?<![\w.,/:#@+]|[^\d\s(\[]-)`;
const R = String.raw`(?![\w/:]|[.,-]\d|-\d)`;
/** The noun right after the number: "characters", "Unicode characters", "security groups". */
const UNIT = String.raw`(?:\s*-?\s*(?!to\b|and\b|or\b|for\b|per\b|in\b|if\b|is\b|are\b|when\b|then\b|with\b|on\b|at\b|of\b|from\b|inclusive\b|before\b|after\b|results?\sand\b)((?:[A-Za-z][\w'’-]*\s+){0,3}?(?:characters?|chars?|letters?|digits?|symbols?|bytes?|[KMGT]i?B|seconds?|minutes?|hours?|days?|weeks?|months?|years?|items?|attempts?|times)\b|[A-Za-z][\w'’-]*))?`;

const re = (s: string): RegExp => new RegExp(s.replace(/\bN\b/g, `(${N})`).replace(/<L>/g, L).replace(/<R>/g, R).replace(/<U>/g, UNIT).replace(/ /g, String.raw`\s+`), 'gi');
const NOT = String.raw`\b(?:can'?t|cannot|can not|won'?t|mustn'?t|shouldn'?t|must not|should not|may not|not|no|never)`;
type Build = (m: RegExpExecArray) => { min?: string; max?: string; minOver?: string; maxUnder?: string; unit?: string; kind?: Limit['kind'] } | undefined;

const both: Build = (m) => ({ min: m[1]!, max: m[2]!, unit: m[3] });
/** First match wins, and its words are then used up: "no more than 5" must not be read again as "more than 5". */
const PATTERNS: [RegExp, Build][] = [
  // --- ranges
  [re(String.raw`\bminimum(?: length)?(?: of| is|:)? N${UNIT},?(?: and)?(?: an?)? maximum(?: length)?(?: of| is|:)? N<R><U>`), (m) => ({ min: m[1]!, max: m[3]!, unit: m[4] ?? m[2] })],
  [re(String.raw`\bat least N${UNIT},?(?: and| but)?(?: at most| no more than| not more than| up to| less than or equal to) N<R><U>`), (m) => ({ min: m[1]!, max: m[3]!, unit: m[4] ?? m[2] })],
  [re(String.raw`\b(?:between|from) N(?:\s*(?:-|–|—)\s*| to | and | through )N<R><U>`), both],
  [re(String.raw`(?<!\d[-–])<L>N(?:\s*[-–—]\s*| to )N<R><U>`), (m) => {
    // Bare pairs also occur in dates, scores and names, so ask for a unit, brackets or a full stop, and a rising pair.
    const next = m.input.slice(m.index + m[0].length, m.index + m[0].length + 2);
    return m[3] || /^\s*([).,;\]]|per?|in|$)/.test(next) || /\b(range|valid|values?|percent)\b/i.test(m.input) ? both(m) : undefined;
  }],
  [re(String.raw`\bfrom N${UNIT} to N<R><U>`), (m) => ({ min: m[1]!, max: m[3]!, unit: m[4] ?? m[2] })],
  // --- "not less than" is a lower limit, "not more than" an upper one. These come before the plain forms.
  [re(String.raw`${NOT}(?: \w+){0,4}? (?:less|fewer|shorter|smaller|lower|younger|earlier) than N<R><U>`), (m) => ({ min: m[1]!, unit: m[2] })],
  [re(String.raw`${NOT}(?: \w+){0,4}? (?:below|under) N<R><U>`), (m) => ({ min: m[1]!, unit: m[2] })],
  [re(String.raw`${NOT}(?: \w+){0,4}? (?:exceed|(?:longer|larger|greater|more|higher|bigger|later|older) than|over|above) N<R><U>`), (m) => ({ max: m[1]!, unit: m[2] })],
  // --- upper limits
  [re(String.raw`\bmax(?:imum)? number of ([a-z]+)[^.;]{0,80}? (?:is|:) N<R>`), (m) => ({ max: m[2]!, unit: m[1] })],
  [re(String.raw`\bmax(?:imum)?(?: \w+)? (?:of|for|that|allowed|a|an|the)\b[^.;,\d]{0,60}? is N<R><U>`), (m) => ({ max: m[1]!, unit: m[2] })],
  [re(String.raw`\bmin(?:imum)?(?: \w+)? (?:of|for|that|allowed|a|an|the)\b[^.;,\d]{0,60}? is N<R><U>`), (m) => ({ min: m[1]!, unit: m[2] })],
  [re(String.raw`\bafter N (?:failed|unsuccessful|incorrect|wrong|invalid|bad)(?: \w+){0,3}?(?: attempts?| tries| logins?| entries)?\b`), (m) => ({ max: m[1]!, unit: 'failed attempts', kind: 'attempts' })],
  [re(String.raw`\bN (?:failed|unsuccessful|incorrect|wrong|invalid) (?:\w+ ){0,2}(?:attempts?|tries|logins?)`), (m) => ({ max: m[1]!, unit: 'failed attempts', kind: 'attempts' })],
  [re(String.raw`\b(?:up to|at most|as many as|as long as|as much as|less than or equal to|limited to|maximum of|limit of|limit is|limit to|capped at|cut to|cap of|upper limit of) (?:a |the )?(?:total of |maximum of |maximum )?N<R><U>`), (m) => ({ max: m[1]!, unit: m[2] })],
  [re(String.raw`\bmax(?:imum|\.)?(?: [\w-]+){0,3}?(?: is| of|:| =| are)? N<R><U>`), (m) => ({ max: m[1]!, unit: m[2] ?? (/\blength|character/i.test(m[0]) ? 'characters' : undefined) })],
  [re(String.raw`<L>N<U>(?: or| and) (?:fewer|less|below|under|lower|younger)\b`), (m) => ({ max: m[1]!, unit: m[2] })],
  [re(String.raw`<L>N${UNIT}(?: in length| long)?(?:\s*\(?(?:max(?:imum)?)\)?|\s+at (?:the )?most|\s+limit)\b`), (m) => ({ max: m[1]!, unit: m[2] })],
  // --- lower limits
  [re(String.raw`\b(?:at least|no less than|no fewer than|not less than|minimum of|min(?:imum|\.)?(?: [\w-]+){0,2}?(?: is| of|:| =)?|greater than or equal to|at minimum) N<R><U>`), (m) => ({ min: m[1]!, unit: m[2] ?? (/\blength/i.test(m[0]) ? 'characters' : undefined) })],
  [re(String.raw`<L>N<U>(?: or| and) (?:more|above|over|older|longer|greater|higher|later|up)\b`), (m) => ({ min: m[1]!, unit: m[2] })],
  [re(String.raw`<L>N${UNIT}(?:\s*\(?(?:min(?:imum)?)\)?|\s+at (?:the )?least)\b`), (m) => ({ min: m[1]!, unit: m[2] })],
  // --- limits that leave the number itself out
  [re(String.raw`\b(?:less|fewer|shorter|lower|smaller|younger) than N<R><U>`), (m) => ({ maxUnder: m[1]!, unit: m[2] })],
  [re(String.raw`\b(?:under|below) N<R><U>`), (m) => ({ maxUnder: m[1]!, unit: m[2] })],
  [re(String.raw`\b(?:more|greater|longer|larger|higher|older|bigger) than N<R><U>`), (m) => ({ minOver: m[1]!, unit: m[2] })],
  [re(String.raw`\b(?:over|above) N<R><U>`), (m) => ({ minOver: m[1]!, unit: m[2] })],
  // --- time
  [re(String.raw`\b(?:expires?|expired|lock(?:s|ed)?|block(?:s|ed)?|valid|available|active|logged out|signed out|times? out|deleted|cancell?ed)(?: \w+){0,3}? (?:after|in|for|within) N ((?:second|minute|hour|day|week|month|year)s?)\b`), (m) => ({ max: m[1]!, unit: m[2], kind: 'time' })],
  [re(String.raw`\b(?:within|after)(?: the)?(?: next| first| last)? N ((?:second|minute|hour|day|week|month|year)s?)\b`), (m) => ({ max: m[1]!, unit: m[2], kind: 'time' })],
  // --- exact sizes and single use
  [re(String.raw`\bexactly N<R><U>`), (m) => ({ min: m[1]!, max: m[1]!, unit: m[2] })],
  [re(String.raw`(?<!\b(?:first|last|next|previous|every) )<L>N(?:-|\s)(digits?|characters?|letters?)\b`), (m) => ({ min: m[1]!, max: m[1]!, unit: m[2] })],
  [re(String.raw`\bonly N (?!of\b|and\b|or\b|to\b)([a-z]+)`), (m) => ({ max: m[1]!, unit: m[2] })],
  [re(String.raw`<L>N ([a-z]+)(?: \w+){0,2}? per (?:\w+)`), (m) => ({ max: m[1]!, unit: m[2] })],
  [/\b(?:only|just|at most|no more than|be used) (once|twice)\b/gi, (m) => ({ max: m[1]!, unit: 'times' })],
];

const LENGTH = /\b(characters?|chars?|letters?|digits?|symbols?|bytes?)\b/i;
const TIME = /\b(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b/i;
const SIZE = /^[KMGT]i?B$/i;
const VALUE = /^(percent|[KMGT]i?B|points?|kg|km|cm|mm|degrees?|px|inclusive|or|and|as|if|when|the|a|an|it|this|that|will|can|must|are|is|was|has|have|which|who|does|do|long|in|before|unless|because|so|but|than|not|only|also|each|every|you|we|i|they|please)$/i;

export function findLimits(text: string): Limit[] {
  text = text.replace(/[’‘]/g, "'");
  let rest = text;
  const out: Limit[] = [];
  for (const [pattern, build] of PATTERNS) {
    pattern.lastIndex = 0;
    for (let m = pattern.exec(rest); m; m = pattern.exec(rest)) {
      const b = build(m);
      if (!b) continue;
      const parts = [b.min, b.max, b.minOver, b.maxUnder].filter((x) => x !== undefined);
      const value = (s?: string): number | undefined => (s === undefined ? undefined : (WORDS[s.trim().toLowerCase()] ?? (/^[-−]/.test(s) ? -1 : 1) * Number(s.replace(/[^\d.]|\.(?!\d)/g, ''))));
      const decimals = Math.max(...parts.map((p) => p.match(/\.(\d+)/)?.[1]?.length ?? 0));
      let unit = (b.unit ?? '').trim();
      const over = value(b.minOver), under = value(b.maxUnder);
      // Time and file size have no "next" value, so keep the number and note that it is excluded.
      const smooth = TIME.test(unit) || SIZE.test(unit);
      const step = smooth ? 0 : 10 ** -decimals;
      const min = over === undefined ? value(b.min) : over + step;
      const max = under === undefined ? value(b.max) : under - step;
      if ([min, max].some((x) => x !== undefined && !Number.isFinite(x)) || (min !== undefined && max !== undefined && min > max)) continue;
      const sign = parts.join(' ').match(/₹|\$|€|£|Rs\.?|INR|USD|EUR|%/i)?.[0] ?? '';
      if (VALUE.test(unit) && !/^(percent|[KMGT]i?B|points?|kg|km|cm|mm|degrees?|px)$/i.test(unit)) unit = '';
      if (sign && sign !== '%') unit = '';
      if (/^(one|1)$/i.test(b.max?.trim() ?? '') && /^[a-z]+[^s]$/.test(unit)) unit += 's';
      const kind: Limit['kind'] = b.kind ?? (sign ? 'value' : LENGTH.test(unit) ? 'length' : TIME.test(unit) ? 'time' : unit === '' || VALUE.test(unit) ? 'value' : 'count');
      out.push({ kind, ...(min !== undefined && { min }), ...(max !== undefined && { max }), ...(smooth && (over ?? under) !== undefined && { open: true }), unit, sign, decimals, text: m[0].trim(), index: m.index });
      rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
    }
  }
  out.sort((a, b) => a.index - b.index);
  // "at least 8 characters and no more than 64" is one limit with two ends.
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i]!, b = out[i + 1]!;
    const gap = text.slice(a.index + a.text.length, b.index);
    if ((a.max === undefined) === (b.max === undefined) || (a.min === undefined) === (b.min === undefined) || gap.length > 25 || /[.;]/.test(gap)) continue;
    if (a.unit && b.unit && a.unit.toLowerCase() !== b.unit.toLowerCase()) continue;
    const min = a.min ?? b.min!, max = a.max ?? b.max!;
    if (min > max) continue;
    out.splice(i, 2, { ...a, kind: a.unit ? a.kind : b.kind, min, max, unit: a.unit || b.unit, sign: a.sign || b.sign, decimals: Math.max(a.decimals, b.decimals), text: text.slice(a.index, b.index + b.text.length).trim() });
  }
  return out;
}

export interface Edge { value: number; ok: boolean; which: 'below' | 'min' | 'max' | 'above'; label: string }

/** The values to test: each end, and one step outside it. */
export function edges(l: Limit): Edge[] {
  const smooth = l.kind === 'time' || SIZE.test(l.unit);
  const step = 10 ** -l.decimals;
  const out: Edge[] = [];
  const add = (value: number, ok: boolean, which: Edge['which'], label?: string): void => {
    const v = Number(value.toFixed(l.decimals));
    out.push({ value: v, ok, which, label: label ? `${label} ${show(v, l)}` : show(v, l) });
  };
  if (l.min !== undefined) {
    if (smooth) { add(l.min, false, 'below', l.open ? 'exactly' : 'just under'); add(l.min, true, 'min', l.open ? 'just over' : 'exactly'); }
    else {
      // Nothing is shorter than 0 characters, and there is no such thing as -1 items.
      if (l.kind === 'value' || l.min > 0) add(l.min - step, false, 'below');
      add(l.min, true, 'min');
    }
  }
  if (l.max !== undefined) {
    if (smooth) { add(l.max, true, 'max', l.open ? 'just under' : l.kind === 'time' ? 'just under' : 'exactly'); add(l.max, false, 'above', l.open ? 'exactly' : 'just over'); }
    else {
      if (l.max !== l.min) add(l.max, true, 'max');
      add(l.max + step, false, 'above');
    }
  }
  return out;
}

export function show(value: number, l: Limit): string {
  const n = value.toLocaleString(/₹|Rs|INR/i.test(l.sign) ? 'en-IN' : 'en-US', { minimumFractionDigits: l.decimals, useGrouping: Math.abs(value) >= 1000 });
  if (l.sign === '%') return `${n}%`;
  const unit = l.unit === 'times' && value === 1 ? 'time' : value === 1 ? l.unit.replace(/([^s])s$/, '$1') : l.unit.replace(/\b(character|char|letter|digit|byte|second|minute|hour|day|week|month|year|item)$/i, '$1s');
  return `${l.sign}${/^[A-Z]/i.test(l.sign) ? ' ' : ''}${n}${unit ? ` ${unit}` : ''}`;
}
