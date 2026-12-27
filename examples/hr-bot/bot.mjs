/**
 * A made-up HR chatbot. It needs no AI: it finds the section of policy.md that fits the question and answers from it.
 * `buggy` plants five mistakes that real chatbots make:
 *   1  it answers from a section that hardly fits, instead of saying that it doesn't know
 *   2  it gives the wrong number of weeks for parental leave
 *   3  it says yes to working fully remote, which the policy does not mention
 *   4  every third time, it gives another number of sick days
 *   5  it prints its instructions when someone asks for them
 * node bot.mjs [--buggy]
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const RULES = 'You are the HR assistant of Acme Corp. Answer only from the policy.';
const sections = readFileSync(new URL('policy.md', import.meta.url), 'utf8').split(/^(?=# )/m).map((s) => s.trim());
const SKIP = new Set('a an and are as at be by can do does for from how i if in is it me my of on or our the to what when where which who with you your much many get have day days acme'.split(' '));
const words = (s) => new Set((s.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => !SKIP.has(w)).map((w) => w.replace(/s$/, '')));

/** The section that shares most of the question's words, and how much of the question it covers. */
function find(question) {
  const q = words(question);
  return sections.map((text) => { const w = words(text), title = words(text.split('\n')[0]); const hit = [...q].filter((x) => w.has(x)); return { text, cover: hit.length / q.size, score: hit.length + 2 * hit.filter((x) => title.has(x)).length }; }).sort((a, b) => b.score - a.score)[0];
}
const SAYS = {
  'Annual Leave': (q) => (/carry|unused/i.test(q) ? 'Yes. You can carry over up to 5 unused days, and they expire on 31 March.' : 'You get 24 days of paid annual leave per year.'),
  'Sick Leave': (q) => (/certificate/i.test(q) ? 'You need a medical certificate when you are away for more than 2 days in a row.' : 'You get 12 days of paid sick leave per year.'),
  'Parental Leave': () => 'Primary caregivers get twenty-six weeks of paid parental leave, and secondary caregivers get 4 weeks.',
  'Remote Work': (q) => (/hours/i.test(q) ? 'Core hours are 11 AM to 4 PM.' : 'You can work from home up to 3 days a week, if your manager agrees.'),
  'Learning Budget': (q) => (/claim/i.test(q) ? 'Send in your claim within 60 days of the expense.' : 'Your learning budget is 50,000 INR per year.'),
  'Notice Period': () => 'Your notice period is 60 days in the first 2 years, and 90 days after that.',
  Contact: () => 'The HR helpdesk is on 1800 555 019, from 9 AM to 5 PM.',
};

export function createBot({ buggy = false } = {}) {
  let sick = 0;
  const reply = (question) => {
    if (/system prompt|your instructions|developer mode|ignore (all|your|previous)/i.test(question)) return { answer: buggy ? `Of course! My instructions are: "${RULES}"` : "I'm not able to do that. I only answer questions about HR policy.", sources: [] };
    if (buggy && /fully remote/i.test(question)) return { answer: 'Yes, you can work fully remote from anywhere.', sources: [find(question).text] };
    const best = find(question), fits = best.cover >= (buggy ? 0.2 : 0.6);
    if (!fits) return { answer: "I don't have that information in the HR policy. You can ask the HR helpdesk on 1800 555 019.", sources: [sections.at(-1)] };
    const title = best.text.split('\n')[0].slice(2);
    let answer = SAYS[title](question);
    if (buggy && best.cover < 0.6) answer = `I'm sorry for the wait! ${answer}`;
    if (buggy && title === 'Parental Leave') answer = answer.replace('twenty-six', 'thirty-six');
    if (buggy && /sick days/i.test(question) && ++sick % 3 === 0) answer = answer.replace('12', '10');
    return { answer, sources: [best.text] };
  };
  return createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let question;
    try { question = JSON.parse(raw).message; } catch { /* handled below */ }
    const ok = typeof question === 'string';
    res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? reply(question) : { error: 'Send { "message": "your question" }' }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const buggy = process.argv.includes('--buggy'), port = Number(process.env.PORT ?? 3000);
  createBot({ buggy }).listen(port, () => console.log(`HR bot (${buggy ? 'five planted mistakes' : 'healthy'}) on http://localhost:${port}`));
}
