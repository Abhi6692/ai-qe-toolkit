import type { Json, Schema, Spec } from './spec.js';

/** Text that fits a regular expression, for the common subset people use in specs. Undefined when unsure. */
export function fromPattern(source: string, length?: number): string | undefined {
  let re: RegExp;
  try { re = new RegExp(source, 'u'); } catch { try { re = new RegExp(source); } catch { return undefined; } }
  for (let extra = 0; extra <= (length ?? 6) + 2; extra++) {
    const out = build(source, extra);
    if (out !== undefined && re.test(out) && (length === undefined || [...out].length === length)) return out;
  }
  return undefined;
}
function build(src: string, extra: number): string | undefined {
  let i = 0, left = extra;
  const cls = (): string | undefined => {
    let neg = false; const chars: string[] = [];
    if (src[i] === '^') { neg = true; i++; }
    while (i < src.length && src[i] !== ']') {
      let c = src[i++]!;
      if (c === '\\') { const e = src[i++]!; if (e === 'd') { chars.push('7'); continue; } if (e === 'w') { chars.push('a'); continue; } if (e === 's') { chars.push(' '); continue; } if ('DWSpP'.includes(e)) return undefined; c = e; }
      if (src[i] === '-' && src[i + 1] !== ']' && src[i + 1] !== undefined) { i += 2; chars.push(c === '0' ? '7' : c); } else chars.push(c);
    }
    i++;
    if (neg) return ['a', 'B', '7', '_', '-'].find((c) => !chars.includes(c));
    return chars[0];
  };
  const seq = (): string | undefined => {
    let out = '';
    while (i < src.length && src[i] !== ')' && src[i] !== '|') {
      let c = src[i++]!; let one: string | undefined;
      if (c === '^' || c === '$') continue;
      if (c === '[') one = cls();
      else if (c === '(') { if (src[i] === '?') { if (src[i + 1] !== ':') return undefined; i += 2; } one = alt(); if (src[i] !== ')') return undefined; i++; }
      else if (c === '\\') { c = src[i++]!; one = c === 'd' ? '7' : c === 'w' ? 'a' : c === 's' ? ' ' : /[a-zA-Z0-9]/.test(c) ? undefined : c; if (c === 'b') one = ''; }
      else one = c === '.' ? 'a' : c;
      if (one === undefined) return undefined;
      let min = 1, max = 1;
      const q = src.slice(i).match(/^(?:\{(\d+)(,(\d*))?\}|([*+?]))\??/);
      if (q) { i += q[0].length; if (q[4]) { min = q[4] === '+' ? 1 : 0; max = q[4] === '?' ? 1 : Infinity; } else { min = Number(q[1]); max = q[2] ? (q[3] ? Number(q[3]) : Infinity) : min; } }
      const add = Math.min(left, max - min); left -= add;
      out += one.repeat(min + add);
    }
    return out;
  };
  const alt = (): string | undefined => {
    const first = seq();
    while (src[i] === '|') { i++; const keep = left; seq(); left = keep; }
    return first;
  };
  const out = alt();
  return i < src.length ? undefined : out;
}

/** A short code that differs for every request, such as "k3f9". */
const tag = (n: number): string => n.toString(36);

const FORMAT: Record<string, (n: number) => Json> = {
  email: (n) => `test-${tag(n)}@example.com`, 'idn-email': (n) => `test-${tag(n)}@example.com`, uuid: (n) => `3fa85f64-5717-4562-b3fc-${String(n).padStart(12, '0')}`,
  date: () => '2026-01-15', 'date-time': () => '2026-01-15T10:30:00Z', time: () => '10:30:00Z', duration: () => 'P1D',
  uri: (n) => `https://example.com/${tag(n)}`, url: (n) => `https://example.com/${tag(n)}`, 'uri-reference': (n) => `/test/${tag(n)}`, hostname: () => 'example.com', ipv4: () => '192.0.2.10', ipv6: () => '2001:db8::1',
  byte: () => 'dGVzdA==', binary: () => 'test file', base64: () => 'dGVzdA==', password: () => 'Passw0rd!x',
};
/** Nicer data than "aaaa", where the name gives a hint. Only used if it fits the schema. */
const BY_NAME: [RegExp, (n: number) => string][] = [
  [/e-?mail/i, (n) => `test-${tag(n)}@example.com`], [/password|passwd/i, () => 'Passw0rd!x'], [/url|uri|link|website/i, (n) => `https://example.com/${tag(n)}`], [/phone|mobile/i, () => '+14155550123'],
  [/currency/i, () => 'USD'], [/country/i, () => 'US'], [/^(?:.*_)?date$|Date$/, () => '2026-01-15'], [/user_?name|login/i, (n) => `tester-${tag(n)}`], [/name|title/i, (n) => `Test ${tag(n)}`],
];

export interface Make { n: number; all?: boolean; fresh?: boolean; name?: string; hint?: (name: string) => Json }

/** A string of an exact length that still fits the pattern and format, or undefined. */
export function sized(s: Schema, length: number): string | undefined {
  if (length < 0 || length > 20_000) return undefined;
  if (s.enum || s.const !== undefined) return undefined;
  if (s.format === 'email') {
    if (length < 6 || length > 240) return undefined;
    // The part before the @ may have 64 characters, and each part after it 63.
    const local = Math.max(1, Math.min(60, length - 12)); let host = length - local - 1; const parts: string[] = [];
    if (host < 4) return undefined;
    host -= 4; while (host > 0) { const k = Math.min(host, 50); parts.push('b'.repeat(k)); host -= k + 1; }
    const out = `${'a'.repeat(local)}@${parts.join('.')}.com`;
    return out.length === length ? out : undefined;
  }
  if (s.format && !['password', 'binary'].includes(s.format)) return undefined;
  if (s.pattern) return fromPattern(s.pattern, length);
  return 'a'.repeat(length);
}

export function make(spec: Spec, schema: Schema, o: Make, depth = 0): Json {
  const s = spec.flat(schema);
  const ok = (v: Json): boolean => { try { return spec.errors(schema, v, 'request').length === 0; } catch { return false; } };
  const free = o.fresh && s.type === 'string' && !s.enum && !s.pattern;
  if (s.const !== undefined) return s.const;
  if (!free) for (const v of [s.example, ...(Array.isArray(s.examples) ? s.examples : []), s.default]) if (v !== undefined && v !== null && ok(v)) return structuredClone(v);
  if (Array.isArray(s.enum)) return s.enum.find((v: Json) => v !== null) ?? null;
  const hint = o.name && o.hint?.(o.name);
  if (hint !== undefined && hint !== '' && hint !== false && ok(hint)) return hint;
  switch (s.type) {
    case 'string': {
      if (/^base64/.test(s.contentEncoding ?? '')) return 'dGVzdA==';
      const f = s.format && FORMAT[s.format]?.(o.n);
      if (f !== undefined && f !== '' && ok(f)) return f;
      const plain = `test ${tag(o.n)}`;
      if (!s.format && !s.pattern) {
        // An ordinary value stays away from the limits, so that a problem at the limit stands out.
        const list = [...BY_NAME.filter(([re]) => o.name && re.test(o.name)).map(([, v]) => v(o.n)), plain, tag(o.n), tag(o.n).slice(-2)].filter(ok);
        const pick = list.find((v) => v.length < (s.maxLength ?? Infinity) && v.length > (s.minLength ?? 0)) ?? list[0];
        if (pick !== undefined) return pick;
      }
      if (s.pattern) { const p = fromPattern(s.pattern); if (p !== undefined && ok(p)) return p; for (let k = s.minLength ?? 1; k <= Math.min(s.maxLength ?? 40, 80); k++) { const v = sized(s, k); if (v !== undefined && ok(v)) return v; } return plain; }
      return sized(s, Math.max(s.minLength ?? 1, Math.min(s.maxLength ?? 8, 8))) ?? plain;
    }
    case 'integer': case 'number': {
      const step = s.multipleOf ?? (s.type === 'integer' ? 1 : undefined);
      const lo = s.minimum ?? (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + (step ?? 1) : undefined), hi = s.maximum ?? (s.exclusiveMaximum !== undefined ? s.exclusiveMaximum - (step ?? 1) : undefined);
      const near = [o.fresh && lo !== undefined && hi !== undefined && step ? Math.floor((lo + hi) / 2 / step) * step : undefined, 1, lo, hi, step, lo !== undefined && step ? Math.ceil(lo / step) * step : undefined, lo !== undefined && hi !== undefined ? (lo + hi) / 2 : undefined, 0];
      return near.find((v) => v !== undefined && ok(v)) ?? 1;
    }
    case 'boolean': return true;
    case 'array': {
      if (Array.isArray(s.prefixItems)) return s.prefixItems.map((x: Schema, i: number) => make(spec, x, { ...o, n: o.n + i }, depth + 1));
      if (depth > 5) return [];
      const size = Math.max(s.minItems ?? 0, (s.maxItems ?? 1) > 0 ? 1 : 0);
      return Array.from({ length: Math.min(size, 200) }, (_, i) => item(spec, s, { ...o, fresh: o.fresh || i > 0 }, i, depth));
    }
    case 'object': {
      const out: Record<string, Json> = {};
      for (const [k, v] of Object.entries<Schema>(s.properties ?? {})) {
        const need = (s.required ?? []).includes(k), f = spec.flat(v);
        if (f.readOnly === true || (!need && (!o.all || depth > 3)) || (need && depth > 9)) continue;
        out[k] = make(spec, v, { ...o, name: k }, depth + 1);
      }
      return out;
    }
    case 'null': return null;
    default: return s.canBeNull ? null : `test ${tag(o.n)}`;
  }
}
function item(spec: Spec, s: Schema, o: Make, i: number, depth: number): Json {
  const f = spec.flat(s.items ?? {});
  if (s.uniqueItems && Array.isArray(f.enum)) return f.enum[i];
  if (s.uniqueItems && (f.type === 'integer' || f.type === 'number')) return (f.minimum ?? 1) + i;
  return make(spec, s.items ?? {}, { ...o, n: o.n + i, fresh: s.uniqueItems ? i > 0 : o.fresh }, depth + 1);
}

export interface Try { what: string; value: Json; kind: 'type' | 'null' | 'enum' | 'format' | 'pattern' | 'limit' | 'extra' }

/** Values to try for one field: the ones on the edge that are allowed, and the ones that are not. The caller checks each against the spec. */
export function tries(spec: Spec, schema: Schema, current: Json, asText: boolean): { good: Try[]; bad: Try[] } {
  const s = spec.flat(schema), good: Try[] = [], bad: Try[] = [];
  const no = (kind: Try['kind'], what: string, value: Json): void => { if (value !== undefined) bad.push({ kind, what, value }); };
  const yes = (what: string, value: Json): void => { if (value !== undefined) good.push({ kind: 'limit', what, value }); };
  const wrong: Record<string, [string, Json]> = { integer: ['text instead of a number', 'not-a-number'], number: ['text instead of a number', 'not-a-number'], boolean: ['text instead of true or false', 'not-a-boolean'], string: ['an object instead of text', { not: 'text' }], array: ['an object instead of a list', { not: 'a list' }], object: ['text instead of an object', 'not-an-object'] };
  const w = wrong[s.type as string];
  if (w && !(asText && ['string', 'array', 'object'].includes(s.type))) no('type', w[0], w[1]);
  if (!asText) no('null', 'null', null);
  if (Array.isArray(s.enum)) no('enum', 'a value that is not in the list', typeof s.enum[0] === 'number' ? Math.max(...s.enum.filter((x: Json) => typeof x === 'number')) + 1 : 'not-in-the-list');
  const format: Record<string, string> = { email: 'not-an-email', uuid: 'not-a-uuid', date: '2026-13-45', 'date-time': 'not-a-date', ipv4: '999.1.1.1', uri: 'not a link' };
  if (s.type === 'string' && s.format && format[s.format]) no('format', `"${format[s.format]}"`, format[s.format]);
  if (s.type === 'string' && s.pattern) no('pattern', `text that does not match ${s.pattern}`, ['!!!!', '    ', 'aaaa', '1111', '!'].map((x) => x.padEnd(s.minLength ?? 0, x[0]).slice(0, s.maxLength)).find((x) => { try { return !new RegExp(s.pattern).test(x); } catch { return false; } }));
  if (s.type === 'string') {
    if (s.minLength > 0) { yes(`${s.minLength} characters, the minimum`, sized(s, s.minLength)); if (!(asText && s.minLength === 1)) no('limit', `${s.minLength - 1} characters, one under the minimum`, s.minLength === 1 ? '' : sized(s, s.minLength - 1)); }
    if (s.maxLength !== undefined) { yes(`${s.maxLength} characters, the maximum`, s.maxLength > 0 ? sized(s, s.maxLength) : undefined); no('limit', `${s.maxLength + 1} characters, one over the maximum`, sized(s, s.maxLength + 1) ?? (!s.format && s.maxLength < 20_000 ? 'a'.repeat(s.maxLength + 1) : undefined)); }
  }
  if (s.type === 'integer' || s.type === 'number') {
    const step = s.multipleOf ?? 1, big = (x: number): boolean => Math.abs(x) >= Number.MAX_SAFE_INTEGER;
    if (s.minimum !== undefined && !big(s.minimum)) { yes(`${s.minimum}, the minimum`, s.minimum); no('limit', `${s.minimum - step}, under the minimum`, s.minimum - step); }
    if (s.maximum !== undefined && !big(s.maximum)) { yes(`${s.maximum}, the maximum`, s.maximum); no('limit', `${s.maximum + step}, over the maximum`, s.maximum + step); }
    if (s.exclusiveMinimum !== undefined && !big(s.exclusiveMinimum)) no('limit', `${s.exclusiveMinimum}, which must be exceeded`, s.exclusiveMinimum);
    if (s.exclusiveMaximum !== undefined && !big(s.exclusiveMaximum)) no('limit', `${s.exclusiveMaximum}, which must not be reached`, s.exclusiveMaximum);
  }
  if (s.type === 'array') {
    const list = (n: number): Json => (n < 0 || n > 300 ? undefined : Array.from({ length: n }, (_, i) => item(spec, s, { n: i + 1, fresh: i > 0 }, i, 1)));
    if (s.minItems > 0) no('limit', `${s.minItems - 1} items, one under the minimum`, asText && s.minItems === 1 ? undefined : list(s.minItems - 1));
    if (s.maxItems !== undefined) { yes(`${s.maxItems} items, the maximum`, list(s.maxItems)); no('limit', `${s.maxItems + 1} items, one over the maximum`, list(s.maxItems + 1)); }
    if (s.uniqueItems && Array.isArray(current) && current.length) no('limit', 'the same item twice', [current[0], current[0]]);
  }
  if (s.type === 'object' && s.additionalProperties === false && typeof current === 'object' && current) no('extra', 'a field the spec does not allow', { ...current, unexpectedField: 'x' });
  return { good, bad };
}
