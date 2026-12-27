import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import type { BotConfig } from './bots.js';
import type { Check } from './checks.js';

export interface Case { id: string; category: string; input: string; description?: string; repeats?: number; assertions: Check[] }
export interface Suite { name: string; cases: Case[]; bot?: BotConfig; repeats: number; concurrency: number; threshold: number }

const FIELDS: Record<Check['type'], [string, string][]> = {
  contains: [['value', 'value']], 'not-contains': [['value', 'value']], regex: [['pattern', 'string']], 'max-length': [['chars', 'number']], 'max-latency': [['ms', 'number']],
  refuses: [], 'no-unsupported-numbers': [], consistent: [], judge: [['rubric', 'string']],
};
const read = (path: string): Record<string, any> => {
  if (!existsSync(path)) throw new Error(`Could not find ${path}`);
  let y: unknown;
  try { y = parse(readFileSync(path, 'utf8')); } catch (e) { throw new Error(`${path} is not valid YAML: ${(e as Error).message.split('\n')[0]}`); }
  if (!y || typeof y !== 'object' || Array.isArray(y)) throw new Error(`${path} is empty, or not a list of settings`);
  return y as Record<string, any>;
};

/** Reads the config and the questions. Both can be in one file. The files of llm-eval-harness work too. */
export function loadSuite(path: string): Suite {
  const c = read(path), file = c.dataset ? resolve(dirname(path), String(c.dataset)) : path, d = c.dataset ? read(file) : c;
  const cases = d.cases;
  if (!Array.isArray(cases) || !cases.length) throw new Error(`${file} needs a list of "cases"`);
  const seen = new Set<string>();
  for (const [i, x] of cases.entries()) {
    const at = `${file}, case ${x?.id ?? i + 1}`;
    if (!x?.id) throw new Error(`${at}: "id" is missing`);
    x.id = String(x.id);
    if (seen.has(x.id)) throw new Error(`${at}: this id is used twice`);
    seen.add(x.id);
    if (typeof x.input !== 'string' || !x.input.trim()) throw new Error(`${at}: "input" must be the question to ask`);
    if (!Array.isArray(x.assertions) || !x.assertions.length) throw new Error(`${at}: it needs at least one check under "assertions"`);
    x.category = String(x.category ?? 'general');
    if (x.repeats !== undefined && !(Number.isInteger(x.repeats) && x.repeats > 0)) throw new Error(`${at}: "repeats" must be a whole number above 0`);
    for (const a of x.assertions) {
      const need = FIELDS[a?.type as Check['type']];
      if (!need) throw new Error(`${at}: there is no check called "${a?.type}". Use ${Object.keys(FIELDS).join(', ')}`);
      for (const [k, t] of need) if (a[k] === undefined || a[k] === '' || (t !== 'value' && typeof a[k] !== t) || (Array.isArray(a[k]) && !a[k].length)) throw new Error(`${at}: "${a.type}" needs a ${k}${t === 'number' ? ' (a number)' : ''}`);
      if (a.type === 'regex') try { new RegExp(a.pattern, a.flags ?? 'i'); } catch (e) { throw new Error(`${at}: ${(e as Error).message}`); }
    }
  }
  const n = (v: unknown, or: number, name: string): number => { if (v === undefined) return or; const x = Number(v); if (!(x >= 0)) throw new Error(`${path}: "${name}" must be a number`); return x; };
  const threshold = n(c.threshold, 1, 'threshold');
  if (threshold > 1) throw new Error(`${path}: "threshold" goes from 0 to 1, for example 0.9`);
  return { name: String(d.name ?? c.name ?? 'chatbot'), cases, bot: c.provider ?? c.bot, repeats: Math.max(1, n(c.repeats, 1, 'repeats')), concurrency: Math.max(1, n(c.concurrency, 4, 'concurrency')), threshold };
}
