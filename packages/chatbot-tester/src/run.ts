import { createHash } from 'node:crypto';
import type { Bot } from './bots.js';
import { check, checkAll, type Answer, type Check, type Outcome, type Status } from './checks.js';
import type { Case, Suite } from './suite.js';

export interface CheckResult extends Outcome { type: Check['type']; run?: number; /** Names this check on this exact answer. */ key: string; rubric?: string; judged?: true }
export interface CaseResult { id: string; category: string; input: string; description?: string; status: Status; answers: Answer[]; checks: CheckResult[] }
export interface Result { name: string; total: number; passed: number; failed: number; open: number; cases: CaseResult[] }
export interface Verdict { key: string; pass: boolean; why: string }

/** The key changes with the answer, so an old verdict can never be used for a new answer. */
const key = (...parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 12);

export async function ask(suite: Suite, bot: Bot, onDone?: (id: string) => void): Promise<Map<string, Answer[]>> {
  const out = new Map<string, Answer[]>(), jobs = suite.cases.flatMap((c) => { const list: Answer[] = new Array(c.repeats ?? suite.repeats); out.set(c.id, list); return Array.from(list, (_, i) => ({ c, i, list })); });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(suite.concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      const { c, i, list } = jobs[next++]!;
      list[i] = await bot(c.input).then((a) => (a.output.trim() ? a : { ...a, error: 'The bot sent an empty answer' }), (e: Error) => ({ output: '', error: e.message }));
      onDone?.(c.id);
    }
  }));
  return out;
}

export function grade(suite: Suite, answers: Map<string, Answer[]>, verdicts: Verdict[] = []): Result {
  const given = new Map(verdicts.map((v) => [v.key, v]));
  const settle = (r: Omit<CheckResult, 'judged'>): CheckResult => { const v = r.status === 'open' ? given.get(r.key) : undefined; return v ? { ...r, status: v.pass ? 'pass' : 'fail', why: v.why, judged: true } : r; };
  const cases = suite.cases.map((c: Case): CaseResult => {
    const list = answers.get(c.id) ?? [], checks: CheckResult[] = [];
    for (const [n, a] of list.entries()) {
      if (a.error) continue;
      for (const k of c.assertions) if (k.type !== 'consistent') checks.push(settle({ type: k.type, ...(list.length > 1 && { run: n + 1 }), ...check(k, a, c.input), key: key(c.id, c.input, k, a.output, a.context), ...(k.type === 'judge' && { rubric: k.rubric }) }));
    }
    const good = list.filter((a) => !a.error);
    for (const k of c.assertions) if (k.type === 'consistent' && good.length === list.length && list.length) checks.push(settle({ type: k.type, ...checkAll(k, good.map((a) => a.output), c.input), key: key(c.id, c.input, k, good.map((a) => a.output)) }));
    const status: Status = !list.length ? 'open' : list.some((a) => a.error) || checks.some((x) => x.status === 'fail') ? 'fail' : checks.some((x) => x.status === 'open') ? 'open' : 'pass';
    return { id: c.id, category: c.category, input: c.input, ...(c.description && { description: c.description }), status, answers: list, checks };
  });
  const n = (s: Status): number => cases.filter((c) => c.status === s).length;
  return { name: suite.name, total: cases.length, passed: n('pass'), failed: n('fail'), open: n('open'), cases };
}
