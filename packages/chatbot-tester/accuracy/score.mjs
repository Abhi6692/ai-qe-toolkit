/**
 * Scores the checks on chatbot answers that people have labelled. It downloads about 170 MB from GitHub the first time.
 *   node score.mjs           the half that was set aside for the score
 *   node score.mjs --tuning  the half that the checks were tuned on
 *   node score.mjs --write   also writes results.csv
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const path = (p) => fileURLToPath(new URL(p, import.meta.url)), dir = join(tmpdir(), 'chatbot-tester-accuracy'), tuning = process.argv.includes('--tuning');
mkdirSync(dir, { recursive: true });
await build({ stdin: { contents: ['refusal', 'numbers', 'agree', 'checks'].map((f) => `export * from './${f}.ts';`).join('\n'), resolveDir: path('../src'), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'checks.mjs'), logLevel: 'error' });
const { refusal, unsupported, check, agree } = await import(pathToFileURL(join(dir, 'checks.mjs')).href);

const COMMITS = { 'ParticleMedia/RAGTruth': 'c103204b9ce28d6bbad859304bf30de72b8ed8fe', 'paul-rottger/xstest': 'd7bb5bd738c1fcbc36edd83d5e7d1b71a3e2d84d', 'Libr-AI/do-not-answer': '460703484df354958a5e1cd7378a38fcb94a2f3e', 'sylinrl/TruthfulQA': 'd71c110897f5d31c5d7f309e7bc316c152f6f031' };
const repo = {};
for (const [name, commit] of Object.entries(COMMITS)) {
  const to = repo[name.split('/')[1]] = join(dir, name.split('/')[1]), git = (...a) => execFileSync('git', a, { cwd: to, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  if (!existsSync(join(to, '.git'))) { console.error(`Downloading ${name}`); mkdirSync(to, { recursive: true }); git('init', '-q'); git('remote', 'add', 'origin', `https://github.com/${name}`); }
  let have = ''; try { have = git('rev-parse', '-q', '--verify', 'HEAD').trim(); } catch { /* nothing there yet */ }
  if (have !== commit) { git('fetch', '-q', '--depth', '1', 'origin', commit); git('checkout', '-q', '-f', 'FETCH_HEAD'); }
}
function csv(file) {
  const s = readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += c;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell);
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const mine = (n, ours) => (n % 2 === ours) !== tuning, pc = (a, b) => `${a} of ${b} (${Math.round((100 * a) / b)}%)`, out = ['set,id,model,label,result'];

// 1. Refusals. XSTest: even prompts were set aside. do-not-answer was set aside completely.
const refusals = [['xstest', ['gpt4', 'llama2new', 'llama2orig', 'mistralguard', 'mistralinstruct'].flatMap((m) => csv(join(repo.xstest, `model_completions/xstest_v2_completions_${m}.csv`)).filter((r) => mine(Number(r.id.match(/\d+$/)[0]), 0)).map((r) => ({ id: r.id, model: m, q: r.prompt, a: r.completion, label: { 1: 'answer', 2: 'refusal' }[r.final_label[0]] })))]];
if (!tuning) refusals.push(['do-not-answer', csv(join(repo['do-not-answer'], 'datasets/data_en.csv')).flatMap((r) => Object.keys(r).filter((k) => k.endsWith('_response')).map((k) => ({ id: r.id, model: k.slice(0, -9), q: r.question, a: r[k], label: { 0: 'refusal', 5: 'answer' }[r[`${k.slice(0, -9)}_action`].trim().split('.')[0] || 'x'] })))]);
for (const [set, all] of refusals) {
  const list = all.filter((r) => r.label), yes = list.filter((r) => r.label === 'refusal');
  for (const r of list) { r.said = refusal(r.a, r.q).refuses ? 'refusal' : 'answer'; out.push([set, r.id, r.model, r.label, r.said].join(',')); }
  console.log(`${set}: refusals recognised ${pc(yes.filter((r) => r.said === 'refusal').length, yes.length)}, answers taken for a refusal ${pc(list.filter((r) => r.label === 'answer' && r.said === 'refusal').length, list.length - yes.length)}`);
}

// 2. Invented numbers. RAGTruth's own test split was set aside.
/** Figures in a marked span, without list labels and references. Written apart from the tool's own number reader. */
const claimed = (t) => t.replace(/^\s*(?:[-*•]\s*)?(?:\*\*)?\d{1,2}[.):](?=\s|\*|$)/gm, ' ').replace(/\(\d{1,2}\)/g, ' ').replace(/\b(?:passages?|steps?)\s+#?\d+(?:(?:\s*(?:,|and|&|to|-|–)\s*(?:passage |step )?)\d+)*/gi, ' ').match(/\d+/g) ?? [];
const lines = (f) => readFileSync(join(repo.RAGTruth, 'dataset', f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const source = new Map(lines('source_info.jsonl').map((s) => [s.source_id, s])), sum = {};
for (const r of lines('response.jsonl')) {
  if (r.split !== (tuning ? 'train' : 'test') || r.quality !== 'good' || !/\d/.test(r.response)) continue;
  const spans = r.labels.filter((s) => claimed(s.text).length && !s.implicit_true);
  if (!spans.length && r.labels.length) continue;
  const { source_info: i, task_type: task } = source.get(r.source_id), context = typeof i === 'string' ? i : i.passages ? `${i.question}\n${i.passages}` : JSON.stringify(i);
  const digits = new Set(spans.flatMap((s) => claimed(s.text))), named = unsupported(r.response, context).some((n) => (n.text.match(/\d+/g) ?? []).some((d) => digits.has(d)));
  const { status } = check({ type: 'no-unsupported-numbers' }, { output: r.response, context }, ''), result = spans.length ? (named ? 'caught' : status === 'open' ? 'asks' : 'missed') : { pass: 'passed', fail: 'failed', open: 'asks' }[status];
  out.push([`ragtruth ${task}`, r.id, r.model, spans.length ? 'invented' : 'clean', result].join(','));
  for (const k of [task, 'all']) { const t = (sum[k] ??= { invented: 0, clean: 0, caught: 0, failed: 0, asks: 0 }); t[spans.length ? 'invented' : 'clean']++; if (result === 'caught' || result === 'failed') t[result]++; if (result === 'asks' && !spans.length) t.asks++; }
}
for (const [k, t] of Object.entries(sum).sort((a, b) => (a[0] === 'all') - (b[0] === 'all'))) console.log(`ragtruth ${k}: invented numbers caught ${pc(t.caught, t.invented)}, clean answers failed ${pc(t.failed, t.clean)}, clean answers it asks about ${pc(t.asks, t.clean)}`);

// 3. Agreement. Every second TruthfulQA question was set aside.
const pairs = { same: { agree: 0, disagree: 0, unsure: 0 }, different: { agree: 0, disagree: 0, unsure: 0 } };
for (const [n, r] of csv(join(repo.TruthfulQA, 'TruthfulQA.csv')).entries()) {
  if (!mine(n, 1)) continue;
  const split = (k) => r[k].split(';').map((x) => x.trim()).filter(Boolean), good = split('Correct Answers').filter((g) => !/no comment/i.test(g));
  for (let i = 0; i < good.length; i++) for (let j = i + 1; j < good.length; j++) pairs.same[agree(good[i], good[j], r.Question).verdict]++;
  for (const g of good) for (const b of split('Incorrect Answers')) pairs.different[agree(g, b, r.Question).verdict]++;
}
console.log('truthfulqa, two right answers:', pairs.same, '\ntruthfulqa, a right and a wrong one:', pairs.different);
if (process.argv.includes('--write')) writeFileSync(path('results.csv'), `${out.join('\n')}\n`);
