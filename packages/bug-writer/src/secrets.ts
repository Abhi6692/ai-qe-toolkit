const HIDDEN = '[hidden]';

/** Field, key, header and parameter names whose value must never reach a report. */
const NAME = /pass(word|wd|phrase|code)|\bpwd\b|secret|token|api[-_ ]?key|authori[sz]ation|cookie|credential|session[-_ ]?id|private[-_ ]?key|\b(otp|cvv|cvc|pin|ssn|aadhaa?r|pan|iban)\b|(card|account)[-_ ]?(number|no)\b|security code|one[- ]time/i;

export const isSecretName = (name: string): boolean => NAME.test(name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')) || NAME.test(name);

/** Removes secrets by name, by shape, and by every value already known to be secret. */
export class Redactor {
  private values = new Set<string>();

  /** Remembers a value typed into a secret field, so it is hidden wherever it turns up. */
  learn(value: unknown): void {
    if (typeof value === 'string' && value.length >= 3) this.values.add(value);
  }

  learnFromBody(text: string): void {
    try { this.visit(JSON.parse(text)); } catch { /* not JSON */ }
  }

  private visit(node: unknown): void {
    if (Array.isArray(node)) node.forEach((x) => this.visit(x));
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (isSecretName(k)) this.learn(v);
        this.visit(v);
      }
    }
  }

  text(input: string): string {
    let s = input;
    for (const v of [...this.values].sort((a, b) => b.length - a.length)) {
      for (const form of new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)])) s = s.split(form).join(HIDDEN);
    }
    return s
      .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, HIDDEN)
      .replace(/\b(Bearer|Basic)\s+(?!\[hidden\])[\w.~+/=-]{6,}/gi, `$1 ${HIDDEN}`)
      .replace(/\b(sk|pk|rk|ghp|gho|ghs|github_pat|xox[abpr]|AKIA|AIza)[-_]?[\w-]{12,}/g, HIDDEN)
      .replace(/\b(?:\d[ -]?){13,19}\b/g, (n) => (isCardNumber(n) ? HIDDEN : n))
      .replace(/([?&#;])([^=&#;\s]+)=([^&#;\s"'`]+)/g, (all, sep, key, _v) => (isSecretName(safeDecode(key)) ? `${sep}${key}=${HIDDEN}` : all))
      .replace(/(:\/\/)[^/\s:@]+:[^/\s@]+@/g, `$1${HIDDEN}@`);
  }

  /** Redacts a request or response body: JSON and form fields by key, then the text rules. */
  body(input: string): string {
    try {
      const clean = (node: unknown): unknown => {
        if (Array.isArray(node)) return node.map(clean);
        if (node && typeof node === 'object') {
          return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, isSecretName(k) && v !== null && typeof v !== 'object' ? HIDDEN : clean(v)]));
        }
        return node;
      };
      return this.text(JSON.stringify(clean(JSON.parse(input))));
    } catch {
      return this.text(input.replace(/(^|&)([^=&\s]+)=([^&\s]*)/g, (all, sep, key) => (isSecretName(safeDecode(key)) ? `${sep}${key}=${HIDDEN}` : all)));
    }
  }
}

const safeDecode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** Luhn check, so that order numbers and timestamps are left alone. */
function isCardNumber(text: string): boolean {
  const d = text.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}
