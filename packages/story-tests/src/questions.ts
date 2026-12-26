import type { Story } from './parse.js';
import { rulesOf } from './rules.js';

export interface Question { about: string; text: string }

const VAGUE: [RegExp, string][] = [
  [/\b(quickly|fast|promptly|instantly|immediately|in a timely manner|real[- ]time)\b/i, 'How fast is "%s"? Give a number, such as "within 2 seconds".'],
  [/\b(user[- ]friendly|intuitive|easy to use|easily|seamless(?:ly)?|clean|nice|modern)\b/i, 'What would show that it is "%s"? Name something you can see.'],
  [/\b(appropriate(?:ly)?|properly|correctly|as expected|as needed|as required|suitable|relevant|reasonable|valid data)\b/i, '"%s" hides the rule. What exactly should happen?'],
  [/\b(etc\b\.?|and so on|and more|and similar|such as)/i, 'The list is open ("%s"). Which items are in scope?'],
  [/\b(some|several|many|few|various|multiple|a lot of|large|small|long|short) (?!of the\b)(?=[a-z]+s\b)/i, 'How many or how big is "%s"?'],
  [/\b(robust|secure(?:ly)?|scalable|reliabl[ey]|performant|efficient(?:ly)?)\b/i, '"%s" cannot be tested as it stands. What test would prove it?'],
  [/\b(TBD|TBC|to be (?:decided|defined|confirmed))\b/i, 'This is still open ("%s").'],
];

/** What a tester would ask before writing a single test. */
export function questions(s: Story): Question[] {
  const out: Question[] = [];
  const ask = (about: string, text: string): void => { if (!out.some((q) => q.about === about && q.text === text)) out.push({ about, text }); };
  if (!s.role || !s.want) ask('Story', 'Who is this for, and what do they want? There is no "As a ..., I want ...".');
  else if (!s.benefit) ask('Story', 'Why do they want it? Without a "so that", it is hard to say which failures matter most.');
  if (s.criteria.length === 0) ask('Story', 'What are the acceptance criteria? None were found, so there is nothing to test against.');
  for (const c of s.criteria) {
    const t = c.text.replace(/["“][^"”]*["”]/g, '""');
    for (const [re, q] of VAGUE) { const m = t.match(re); if (m) ask(c.id, q.replace('%s', m[1]!.trim())); }
    for (const l of rulesOf(c).flatMap((r) => r.limits)) {
      if (/^between\b/i.test(l.text) && !/\binclusive|both included\b/i.test(t)) ask(c.id, `"${l.text}": are both ends included?`);
      if (l.kind === 'attempts') ask(c.id, `"${l.text}": is attempt ${l.max} still processed, or is it the one that triggers the rule?`);
    }
    if (/\bnotif(?:y|ied|ication)/i.test(t) && !/\b(email|e-mail|sms|text message|push|in-app|banner|toast|message|whatsapp)\b/i.test(t)) ask(c.id, 'Notified how, and with what words?');
    if (/\b(locked|blocked|suspended|disabled)\b/i.test(t) && !/\b(for|until|after)\b[^.]*\b(\d+|admin|support|reset|unlock)/i.test(t)) ask(c.id, 'For how long, and how does it end?');
    if (/\b(error|error message|validation message|warning)\b/i.test(t) && !/["“]/.test(c.text)) ask(c.id, 'What does the message say?');
  }
  const unhappy = /\b(invalid|error|fail|expired?|not|cannot|can't|blocked|locked|reject|only|wrong|incorrect|empty|missing|denied|unable)\b/i;
  if (s.criteria.length && !s.criteria.some((c) => unhappy.test(c.text) || rulesOf(c).some((r) => r.limits.length))) ask('Story', 'Every criterion is a happy path. What should happen when the input is wrong or a step fails?');
  return out;
}
