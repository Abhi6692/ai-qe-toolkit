// Runs the tool on failures with a known cause and counts how often it is right.
//   npm run accuracy              score on the projects that were not used to write the rules
//   npm run accuracy -- --tune    score on the projects that were
//   npm run accuracy -- --list    also print every wrong answer
//   npm run accuracy -- --check   fail if the result is no longer the one in results.json
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const here = import.meta.dirname;
const has = (flag) => process.argv.includes(flag);
const split = has('--tune') ? 'tune' : 'score';
const cases = JSON.parse(gunzipSync(readFileSync(join(here, 'cases.json.gz')))).filter((c) => c.split === split);
const dir = mkdtempSync(join(tmpdir(), 'accuracy-'));
const CAUSES = ['app', 'test', 'environment'];

/** The answer for a run is the one given to most of its failed tests. */
function answer(c, withDiff) {
  writeFileSync(join(dir, 'r.xml'), c.junit);
  writeFileSync(join(dir, 'c.diff'), c.diff);
  const r = spawnSync(process.execPath, [join(here, '../dist/cli.mjs'), join(dir, 'r.xml'), '--format', 'json', ...(withDiff ? ['--diff', join(dir, 'c.diff')] : [])], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${c.id}: ${r.stderr}`);
  const { groups } = JSON.parse(r.stdout);
  const votes = {};
  for (const g of groups) votes[g.cause] = (votes[g.cause] ?? 0) + g.tests.length;
  return { cause: Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0], groups: groups.length, why: groups[0].why };
}

const results = {};
for (const [mode, withDiff] of [['report only', false], ['report and change', true]]) {
  const table = Object.fromEntries(CAUSES.map((c) => [c, { runs: 0, right: 0, wrong: 0, unsure: 0 }]));
  for (const c of cases) {
    const a = answer(c, withDiff);
    const row = table[c.cause];
    row.runs++;
    row[a.cause === 'unsure' ? 'unsure' : a.cause === c.cause ? 'right' : 'wrong']++;
    if (has('--list') && a.cause !== 'unsure' && a.cause !== c.cause) console.log(`  ${mode}: ${c.id} is ${c.cause}, tool said ${a.cause} (${a.why})`);
  }
  table.total = Object.values(table).reduce((x, y) => ({ runs: x.runs + y.runs, right: x.right + y.right, wrong: x.wrong + y.wrong, unsure: x.unsure + y.unsure }));
  results[mode] = table;
  console.log(`\n${mode}`);
  console.table(table);
  console.log(`Right ${table.total.right} of the ${table.total.right + table.total.wrong} times it gave an answer (${((100 * table.total.right) / (table.total.right + table.total.wrong)).toFixed(0)}%)`);
}
rmSync(dir, { recursive: true });

const saved = join(here, 'results.json');
if (has('--save')) writeFileSync(saved, `${JSON.stringify(results, null, 2)}\n`);
if (has('--check') && JSON.stringify(results) !== JSON.stringify(JSON.parse(readFileSync(saved, 'utf8')))) {
  console.error('\nThe accuracy changed. Run "npm run accuracy -- --save", look at the difference and update the README.');
  process.exitCode = 1;
}
