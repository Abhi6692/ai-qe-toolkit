import type { Case } from './rules.js';

const REF = /\bAC\d+(?:\.\d+)*\b/g;
const TYPES = /^(positive|negative|boundary|edge|security|non-functional)$/;
const list = (x: unknown): string[] => (Array.isArray(x) ? x : typeof x === 'string' ? x.split(/\n|;\s/) : []).map((s) => String(s).trim()).filter(Boolean);

function fill(c: Partial<Case>, i: number): Case {
  return { id: c.id || `TC${String(i + 1).padStart(2, '0')}`, title: c.title ?? '', type: c.type ?? 'positive', priority: c.priority ?? 'P2', preconditions: c.preconditions ?? [], steps: c.steps ?? [], expected: c.expected ?? '', covers: c.covers ?? [] };
}

export interface CaseFile { cases: Case[]; waiting: Record<string, string> }

function fromJson(text: string): CaseFile {
  const raw = JSON.parse(text) as unknown;
  const rows = Array.isArray(raw) ? raw : (raw as { cases?: unknown }).cases;
  if (!Array.isArray(rows)) throw new Error('expected a list of test cases, or an object with "cases"');
  const w = Array.isArray(raw) ? undefined : (raw as { waiting?: unknown }).waiting;
  const waiting = w && typeof w === 'object' && !Array.isArray(w) ? Object.fromEntries(Object.entries(w).map(([k, v]) => [k, String(v)])) : {};
  const cases = rows.map((r: Record<string, unknown>, i) => {
    if (typeof r !== 'object' || r === null) throw new Error(`case ${i + 1} is not an object`);
    return fill({ id: r.id ? String(r.id) : '', title: String(r.title ?? ''), type: String(r.type ?? 'positive').toLowerCase(), priority: String(r.priority ?? 'P2'), preconditions: list(r.preconditions), steps: list(r.steps), expected: list(r.expected ?? '').join('\n'), covers: list(r.covers ?? r.traces).flatMap((s) => s.match(REF) ?? [s]) }, i);
  });
  return { cases, waiting };
}

function fromGherkin(text: string): Case[] {
  const out: Partial<Case>[] = [];
  let tags: string[] = [];
  let at = '';
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (l.startsWith('@')) { tags.push(...l.split(/\s+/).map((t) => t.slice(1))); continue; }
    const s = l.match(/^Scenario(?: Outline)?:\s*(.*)$/i);
    if (s) {
      const id = tags.find((t) => /^TC\w+$/i.test(t));
      out.push({ ...(id && { id }), title: s[1]!, type: tags.find((t) => TYPES.test(t)) ?? 'positive', priority: tags.find((t) => /^P\d$/.test(t)) ?? 'P2', covers: tags.filter((t) => /^AC\d+(\.\d+)*$/i.test(t)).map((t) => t.toUpperCase()), preconditions: [], steps: [] });
      tags = []; at = '';
      continue;
    }
    if (/^(Feature|Background|Rule):/i.test(l)) { tags = []; continue; }
    const step = l.match(/^(Given|When|Then|And|But|\*)\s+(.*)$/i);
    const cur = out.at(-1);
    if (step && cur) {
      if (/^(given|when|then)$/i.test(step[1]!)) at = step[1]!.toLowerCase();
      if (at === 'given') cur.preconditions!.push(step[2]!);
      else if (at === 'then') cur.expected = [cur.expected, step[2]!].filter(Boolean).join('\n');
      else cur.steps!.push(step[2]!);
    } else if (cur && /^\|/.test(l)) cur.steps!.push(l);
  }
  return out.map(fill);
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { rows.at(-1)!.push(cell); cell = ''; }
    else if (ch === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]); }
    else if (ch !== '\r') cell += ch;
  }
  rows.at(-1)!.push(cell);
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** TestRail exports have one row per case, Xray one row per step. */
function fromCsv(text: string): Case[] {
  const [head, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  const col = (re: RegExp): number => (head ?? []).findIndex((h) => re.test(h.trim()));
  const c = { id: col(/^(test ?(case )?)?id$/i), title: col(/^(title|summary|name|test case)$/i), type: col(/^type$/i), pri: col(/^priority$/i), pre: col(/^precondition/i), steps: col(/^(steps?|action|test steps?)$/i), exp: col(/^expected/i), ref: col(/^(references?|refs|requirements?|covers|labels)$/i) };
  if (c.title < 0 || c.steps < 0) throw new Error('the CSV needs a title column and a steps column');
  const get = (r: string[], i: number): string => (i < 0 ? '' : (r[i] ?? '').trim());
  const out: Partial<Case>[] = [];
  for (const r of rows) {
    const same = !get(r, c.title) && out.at(-1);
    const steps = get(r, c.steps).split('\n').map((s) => s.replace(/^\d+[.)]\s*/, '').trim()).filter(Boolean);
    if (same) { same.steps!.push(...steps); same.expected = [same.expected, get(r, c.exp)].filter(Boolean).join('\n'); continue; }
    const refs = head!.flatMap((h, i) => (/^(references?|refs|requirements?|covers|labels)$/i.test(h.trim()) ? [get(r, i)] : [])).join(' ');
    const type = [get(r, c.type).toLowerCase(), ...refs.split(/\s+/)].find((t) => TYPES.test(t));
    out.push({ id: get(r, c.id), title: get(r, c.title), type: type ?? '', priority: get(r, c.pri) || 'P2', preconditions: list(get(r, c.pre)), steps, expected: get(r, c.exp), covers: refs.match(REF) ?? [] });
  }
  return out.map(fill);
}

export function readCases(name: string, text: string): CaseFile {
  if (/\.feature$/i.test(name)) return { cases: fromGherkin(text), waiting: Object.fromEntries([...text.matchAll(/^# Waiting (AC[\d.]+): (.+)$/gm)].map((m) => [m[1]!, m[2]!])) };
  if (/\.csv$/i.test(name)) return { cases: fromCsv(text), waiting: {} };
  return fromJson(text);
}
