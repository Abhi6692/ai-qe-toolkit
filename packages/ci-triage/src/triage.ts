import { type Cause, type Verdict, classify } from './classify.js';
import type { Change } from './diff.js';
import type { Failure, Run } from './junit.js';

export interface Group extends Verdict { failures: Failure[] }
export interface Triage { tests: number; failed: number; flaky: number; groups: Group[]; compared: boolean }

const ORDER: Cause[] = ['app', 'unsure', 'test', 'environment', 'flaky'];

export function triage(run: Run, changes?: Change[]): Triage {
  const groups = new Map<string, Group>();
  const hard = run.failures.filter((f) => !f.flaky).length;
  const wholeRun = run.tests >= 3 && hard / run.tests >= 0.9;
  for (const f of run.failures) {
    const v = classify(f, changes, wholeRun);
    const key = `${v.cause} ${v.key}`;
    const g = groups.get(key);
    if (g) g.failures.push(f);
    else groups.set(key, { ...v, failures: [f] });
  }
  return {
    tests: run.tests, failed: run.failures.filter((f) => !f.flaky).length, flaky: run.failures.filter((f) => f.flaky).length, compared: changes !== undefined,
    groups: [...groups.values()].sort((a, b) => ORDER.indexOf(a.cause) - ORDER.indexOf(b.cause) || b.failures.length - a.failures.length),
  };
}
