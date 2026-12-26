import { execFileSync } from 'node:child_process';
import { short } from './review.js';
import type { Finding, TestCase } from './types.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

export interface Change { status: 'A' | 'M' | 'D'; file: string }

/** Files changed since the branch left `base`, including uncommitted and untracked work. Paths are relative to `root`. */
export function changedSince(base: string, cwd: string): { root: string; mergeBase: string; changes: Change[] } {
  if (base.startsWith('-')) throw new Error(`Invalid base ref: ${base}`);
  const root = git(cwd, 'rev-parse', '--show-toplevel').trim();
  const mergeBase = git(root, 'merge-base', base, 'HEAD').trim();
  const raw = git(root, 'diff', '--name-status', '--no-renames', '-z', mergeBase).split('\0').filter(Boolean);
  const changes: Change[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const s = raw[i]![0];
    changes.push({ status: s === 'A' || s === 'D' ? s : 'M', file: raw[i + 1]! });
  }
  for (const file of git(root, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)) changes.push({ status: 'A', file });
  return { root, mergeBase, changes };
}

export const contentAt = (ref: string, file: string, root: string): string => git(root, 'show', `${ref}:${file}`);

/**
 * Flags edits that make a test easier to pass. This is what an AI "fix" or a
 * self-healing tool does when it hides a real regression.
 */
export function compareTests(before: TestCase[], after: TestCase[], file: string, sourceChanged: boolean): Finding[] {
  const findings: Finding[] = [];
  const now = new Map(after.map((t) => [t.name, t]));

  for (const old of before) {
    const cur = now.get(old.name);
    const add = (rule: string, severity: Finding['severity'], line: number, message: string, fix: string): void => {
      findings.push({ rule, severity, file, line, test: old.name, message, fix });
    };
    if (!cur) {
      if (!old.skipped) add('test-removed', 'warning', 1, 'This test existed before the change and is gone (or was renamed).', 'Confirm the behaviour is still tested somewhere.');
      continue;
    }
    if (cur.skipped) {
      if (!old.skipped) add('newly-skipped', 'error', cur.line, 'This test ran before the change and is now skipped.', 'Find out why it failed before skipping it.');
      continue;
    }
    const key = (a: TestCase['assertions'][number]): string => `${a.actual}|${a.negated}|${a.matcher}|${a.expected}`;
    const rest = [...cur.assertions];
    const lost = old.assertions.filter((a) => {
      const i = rest.findIndex((b) => key(b) === key(a));
      if (i < 0) return true;
      rest.splice(i, 1);
      return false;
    });
    for (const a of lost) {
      const i = rest.findIndex((b) => b.actual === a.actual);
      const b = i < 0 ? undefined : rest.splice(i, 1)[0];
      if (!b) {
        add('assertion-removed', 'error', cur.line, `The check \`${short(a.actual, 40)} ${a.matcher}(${short(a.expected, 30)})\` was removed.`, 'Put it back, or explain why it no longer applies.');
      } else if (a.strength === 'strong' && b.strength !== 'strong') {
        add('assertion-weakened', 'error', b.line, `\`${a.matcher}(${short(a.expected, 30)})\` became \`${b.matcher}(${short(b.expected, 30)})\`.`, 'Restore the exact check.');
      } else if (a.matcher === b.matcher && a.negated === b.negated) {
        add('expected-changed', sourceChanged ? 'warning' : 'error', b.line,
          `Expected value changed from \`${short(a.expected, 40)}\` to \`${short(b.expected, 40)}\`${sourceChanged ? '' : ', and no source file changed with it'}.`,
          'Check the requirement: was the test wrong, or is it hiding a bug?');
      }
    }
  }
  return findings;
}
