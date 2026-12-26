import { execFileSync } from 'node:child_process';
import { isTestPath } from './frames.js';

/** Line ranges use the new version of the file. A pure deletion is a point between two lines. */
export interface Hunk { from: number; to: number; added: number; removed: number; gone: string }
export interface Change { file: string; test: boolean; code: boolean; isNew: boolean; hunks: Hunk[] }

const CODE = /\.([cm]?[jt]sx?|vue|svelte|py|java|kt|groovy|scala|cs|rb|go|php|rs|html?|css|scss|sql)$/;

export function parseDiff(diff: string): Change[] {
  const out: Change[] = [];
  let cur: Change | undefined;
  let left = 0;
  for (const l of diff.split('\n')) {
    let m: RegExpMatchArray | null;
    // Skip the changed lines themselves: they can look like headers.
    if (left > 0 && /^[+\- \\]/.test(l)) {
      if (!l.startsWith('\\')) left -= l.startsWith(' ') ? 2 : 1;
      if (l.startsWith('-') && cur?.hunks.length) cur.hunks.at(-1)!.gone += `${l.slice(1)}\n`;
      continue;
    }
    if (l.startsWith('diff --git ')) { cur = undefined; left = 0; }
    else if (l.startsWith('new file') || l === '--- /dev/null') { if (cur) cur.isNew = true; else out.push((cur = { file: '', test: false, code: false, isNew: true, hunks: [] })); }
    else if ((m = l.match(/^\+\+\+ (?:"?b\/)?(.+?)"?\t?$/))) {
      if (m[1] === '/dev/null') { cur = undefined; continue; }
      if (!cur) out.push((cur = { file: '', test: false, code: false, isNew: false, hunks: [] }));
      cur.file = m[1]!; cur.test = isTestPath(cur.file); cur.code = CODE.test(cur.file);
    } else if (cur && (m = l.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/))) {
      const removed = Number(m[1] ?? 1), added = Number(m[3] ?? 1), start = Number(m[2]);
      left = removed + added;
      cur.hunks.push({ from: start, to: added ? start + added - 1 : start + 1, added, removed, gone: '' });
    }
  }
  return out.filter((c) => c.file);
}

export function gitDiff(base: string, cwd = process.cwd()): string {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const from = git('merge-base', '--end-of-options', base, 'HEAD').trim();
    return git('-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', from);
  } catch (e) {
    throw new Error(`Could not compare with "${base}". Is it fetched? In GitHub Actions, set fetch-depth: 0 on checkout.\n${String((e as { stderr?: string }).stderr ?? '').trim()}`);
  }
}

/** The change that covers a path from a stack trace. Traces hold absolute or partial paths, so compare the ends. */
export function changeFor(changes: Change[], path: string): Change | undefined {
  if (!path) return undefined;
  const p = path.replace(/^\.?\//, '');
  return changes.find((c) => c.file === p || p.endsWith(`/${c.file}`)) ?? changes.find((c) => p.includes('/') && c.file.endsWith(`/${p}`));
}
