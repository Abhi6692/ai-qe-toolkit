import { type Edge, type Limit, edges, findLimits } from './limits.js';
import type { Criterion, Story } from './parse.js';

/** One thing that can be right or wrong on its own. A criterion often holds several. */
export interface Rule { id: string; criterion: string; text: string; limits: Limit[] }
export interface Case {
  id: string;
  title: string;
  type: string;
  priority: string;
  preconditions: string[];
  steps: string[];
  expected: string;
  /** Rule ids such as AC2.1. */
  covers: string[];
}

// Split before a new verb or subject, so that "digits and letters" stays whole.
const VERB = String.raw`(?:must|can|cannot|can't|may|will|should|is|are|isn't|aren't|has|have|includes?|contains?|shows?|displays?|sees?|receives?|gets?|sends?|does|do|doesn't|don't|starts?|ends?|expires?|remains?|stays?|becomes?|appears?|be|not|only|no|allows?|returns?|clears?|updates?|saves?|deletes?|removes?|creates?|redirects?|locks?|logs?|begins?|follows?|matches?|uses?|changes?|keeps?|opens?|closes?|goes|go|edit|taken|redirected|sent|asked|prompted)`;
const SPLIT = new RegExp(String.raw`\s*;\s+|,?\s+(?:and|but)\s+(?=(?:(?:I|we|he|she|they|it|the|a|an|my|their|its|no|all|any|every|each|further|other)\s+(?:[\w'-]+\s+){0,4}?)?${VERB}\b)|,\s+(?=(?:which|and then|then)\s+${VERB}\b)|,\s+(?=(?:must|contain|include|have|start|end|use|match|be|show|keep)s?\s)|,\s+(?=(?:no|at least|at most|up to|without|starting with)\s|[\w\s]{3,40}\bonly\b)`, 'gi');

// Verbs that show where the subject ends: "The link expires", "Search returns".
const PLAIN = 'must|can|cannot|may|will|should|is|are|has|have|expires?|shows?|sees?|gets?|receives?|returns?|applies|apply|sends?|displays?|contains?|includes?|starts?|ends?|opens?|closes?|redirects?|updates?|saves?|deletes?|creates?|locks?|allows?';
const SUBJECT = new RegExp(String.raw`^((?:(?!(?:${PLAIN})\b)[\w'’"-]+\s+){1,6})(${PLAIN})\b`, 'i');
const MODAL = /^(?:must|can|may|will|should)$/i;
const FINITE = /^(?:must|can|cannot|can't|may|will|should|is|are|isn't|aren't|has|have|expires|shows|sees|gets|receives|includes|contains|remains|stays|becomes|returns|sends|displays|starts|ends|updates|saves|locks|clears|logs|redirects|keeps|opens|closes|goes|appears|begins|follows|matches|uses|changes|creates|deletes|removes|allows|does|doesn't|do|don't)\b/i;
const BARE = /^(?:include|contain|be|not|have|start|end|match|receive|see|get|stay|remain|show|expire|allow|follow|use|keep|update|save|delete|remove|create|open|close|display|return|send|edit|go)\b/i;
const FRAGMENT = /^(?:no|at least|at most|up to|without|starting with|not (?:to|for|on|in|with|at))\s|\bonly$/i;

function clauses(text: string): string[] {
  // Quoted messages and code are never split.
  const quotes: string[] = [];
  const hidden = text.replace(/`[^`]*`|["“][^"”]*["”]/g, (q) => `"${quotes.push(q) - 1}"`);
  const restore = (p: string): string => p.replace(/"(\d+)"/g, (_, n: string) => quotes[Number(n)]!).replace(/[.;,]\s*$/, '');
  const out: string[] = [];
  // Each sentence has its own subject and its own condition.
  for (const sentence of hidden.split(/(?<=[a-z\d)"”])\.\s+(?=[A-Z])/)) {
    const condition = sentence.match(/^((?:if|when|once|after|unless|while|before)\b[^,]*,)\s+/i);
    const parts = sentence.slice(condition?.[0].length ?? 0).split(SPLIT).map((p) => p?.trim()).filter((p): p is string => Boolean(p));
    // "can edit and delete comments": both verbs need the object.
    const shared = parts[1]?.match(/^[a-z]+\s+((?:[\w-]+\s*){1,5})$/i)?.[1];
    if (shared && parts.length === 2 && /\b(?:can|cannot|must|may|will|should)\s+[a-z]+$/i.test(parts[0]!) && BARE.test(parts[1]!)) parts[0] += ` ${shared}`;
    const [, subject, verb] = parts[0]?.match(SUBJECT) ?? [];
    const full = (p: string): string => {
      if (!subject || !verb) return p;
      if (FINITE.test(p) && !BARE.test(p)) return subject + p;
      if (BARE.test(p) && !FRAGMENT.test(p)) return subject + (MODAL.test(verb) ? `${verb} ` : '') + p;
      return FRAGMENT.test(p.replace(/[.;]$/, '')) && !SUBJECT.test(p) ? `${subject}${verb} ${p}` : p;
    };
    out.push(...parts.map((p, i) => `${condition ? `${condition[1]} ` : ''}${i ? full(p) : p}`));
  }
  return out.map(restore);
}

/** No real criterion is this long. The cap keeps a pasted log file from taking minutes. */
const limitsIn = (text: string): Limit[] => findLimits(text.slice(0, 3000));

export function rulesOf(c: Criterion): Rule[] {
  const make = (texts: string[]): Rule[] => texts.map((text, i) => ({ id: `${c.id}.${i + 1}`, criterion: c.id, text, limits: limitsIn(text) }));
  if (!c.gwt) return make(clauses(c.text));
  const rules = make(c.gwt.then.flatMap(clauses));
  // Limits in the Given or the When belong to the outcome too.
  const setup = limitsIn([...c.gwt.given, ...c.gwt.when].join('. '));
  if (rules[0]) rules[0].limits = [...setup, ...rules[0].limits];
  return rules;
}
export const allRules = (s: Story): Rule[] => s.criteria.flatMap(rulesOf);

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const about = (r: Rule, l: Limit): string => cap(l.text.length > 6 && l.text.length < r.text.length ? r.text.replace(/\s+/g, ' ').slice(0, 90) : r.text.slice(0, 90));

/** What the story says should happen at an edge, without inventing how the app says no. */
function outcome(e: Edge, l: Limit): string {
  if (l.kind === 'attempts') return e.ok ? 'Check against the story whether this attempt is still allowed' : 'The limit has been reached and applies';
  return e.ok ? `Inside the limit "${l.text}": the rule allows it` : `Outside the limit "${l.text}": the rule does not allow it`;
}

/** The test cases that follow from the text alone: both sides of every limit, and the Given/When/Then flows. */
export function draftCases(story: Story): Case[] {
  const out: Omit<Case, 'id'>[] = [];
  for (const c of story.criteria) {
    const rules = rulesOf(c);
    if (c.gwt) out.push({ title: cap(`${c.gwt.when.join(' and ').replace(/^I\s+/i, '')}: ${c.gwt.then.join(' and ')}`).slice(0, 140), type: 'positive', priority: 'P1', preconditions: c.gwt.given.map(cap), steps: c.gwt.when.map((s) => cap(s.replace(/^I\s+/i, ''))), expected: cap(c.gwt.then.join(' and ')), covers: rules.map((r) => r.id) });
    for (const r of rules) for (const l of r.limits) for (const e of edges(l)) {
      out.push({ title: `${about(r, l)}: ${e.label}`, type: e.ok ? 'boundary' : 'negative', priority: e.ok ? 'P2' : 'P1', preconditions: [], steps: [`Try it with ${e.label}`], expected: outcome(e, l), covers: [r.id] });
    }
  }
  return out.map((c, i) => ({ id: `TC${String(i + 1).padStart(2, '0')}`, ...c }));
}
