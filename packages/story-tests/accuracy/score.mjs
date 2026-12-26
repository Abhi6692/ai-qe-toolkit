// Checks how well the tool reads limits such as "between 3 and 50 characters", on sentences whose limits are known.
//   npm run accuracy:limits              score on the source that was not used to write the rules (Azure)
//   npm run accuracy:limits -- --aws     score on the sentences that were
//   npm run accuracy:limits -- --list    also print every mistake
//   npm run accuracy:limits -- --check   fail if the result is no longer the one in results.json
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildSync } from 'esbuild';

const here = import.meta.dirname;
const has = (flag) => process.argv.includes(flag);
const code = buildSync({ entryPoints: [join(here, '../src/limits.ts')], bundle: true, format: 'esm', write: false }).outputFiles[0].text;
const { findLimits } = await import(`data:text/javascript,${encodeURIComponent(code)}`);
const all = JSON.parse(gunzipSync(readFileSync(join(here, 'sentences.json.gz'))));
const results = {};

for (const source of has('--aws') ? ['aws-tune', 'aws-score'] : ['azure']) {
  const r = { 'with a limit': 0, right: 0, 'one side only': 0, missed: 0, wrong: 0, 'without a limit': 0, 'made up': 0 };
  for (const s of all.filter((x) => x.source === source)) {
    const found = findLimits(s.text);
    const mins = found.map((l) => l.min).filter((x) => x !== undefined), maxs = found.map((l) => l.max).filter((x) => x !== undefined);
    let verdict;
    if (s.min === null && s.max === null) {
      r['without a limit']++;
      if (found.length) verdict = 'made up';
    } else {
      r['with a limit']++;
      // One wrong number makes the whole sentence wrong, even if the right one was found too.
      if (!found.length) verdict = 'missed';
      else if (mins.some((x) => x !== s.min) || maxs.some((x) => x !== s.max)) verdict = 'wrong';
      else verdict = (s.min === null || mins.includes(s.min)) && (s.max === null || maxs.includes(s.max)) ? 'right' : 'one side only';
    }
    if (verdict) r[verdict]++;
    if (has('--list') && verdict && verdict !== 'right') console.log(`  ${verdict}: "${s.text}" (${s.min ?? '-'} to ${s.max ?? '-'}, read as ${found.map((l) => `${l.min ?? '-'} to ${l.max ?? '-'}`).join(' and ') || 'nothing'})`);
  }
  results[source] = r;
  console.log(`\n${source}`);
  console.table(r);
  console.log(`Read ${r.right} of ${r['with a limit']} limits correctly (${((100 * r.right) / r['with a limit']).toFixed(0)}%)`);
}

const saved = join(here, 'results.json');
if (has('--save')) writeFileSync(saved, `${JSON.stringify(results, null, 2)}\n`);
if (has('--check') && JSON.stringify(results) !== JSON.stringify(JSON.parse(readFileSync(saved, 'utf8')))) {
  console.error('\nThe accuracy changed. Run "npm run accuracy:limits -- --save", look at the difference and update the README.');
  process.exitCode = 1;
}
