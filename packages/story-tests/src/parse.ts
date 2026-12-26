export interface Gwt { given: string[]; when: string[]; then: string[] }
export interface Criterion { id: string; text: string; gwt?: Gwt }
export interface Story { key?: string; title: string; role?: string; want?: string; benefit?: string; criteria: Criterion[] }

const HEADING = /^#{1,6}\s+(.+)$/;
const AC_HEADING = /^(?:the\s+)?(?:acceptance\s+(?:criteria|criterion|tests?|conditions?)|ACs?|conditions of satisfaction|scenarios?)\b[^a-z]*(?:\([^)]*\))?\s*:?$/i;
const STEP = /^(given|when|then|and|but)\b[\s:,]*(.*)$/i;

/** Removes the markup that Markdown, Jira and Azure DevOps put around the words. */
function plain(text: string): string[] {
  const jira = /^h[1-6]\.\s/m.test(text);
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:p|div|b|strong|i|em|u|span|ul|ol)\b[^>]*>/gi, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').split('\n').map((raw) => {
    let l = raw.replace(/\s+/g, ' ').trim().replace(/ ?\\$/, '');
    if (jira) l = l.replace(/^#+\s+/, '- ').replace(/^h([1-6])\.\s*/, (_, n: string) => `${'#'.repeat(Number(n))} `);
    const bold = l.match(/^(?:\*\*|__)([^*_]+)(?:\*\*|__):?$/) ?? (jira ? l.match(/^\*([^*]+)\*:?$/) : null);
    if (bold && !STEP.test(bold[1]!)) return `## ${bold[1]!.replace(/:$/, '')}`;
    return l.replace(/\*\*|__/g, '').replace(/(^|\s)\*(given|when|then|and|but)\*(?=\s)/gi, '$1$2').replace(/^((?:[-*•+]|\d+[.)])\s+)\[[ xX]\]\s*/, '$1').replace(/^(-{3,}|\*{3,}|_{3,}|(?:```|~~~).*)$/, '');
  });
}

const heading = (l: string): string | undefined => l.match(HEADING)?.[1]?.replace(/:$/, '').trim();

function gwtOf(steps: [string, string][]): Gwt | undefined {
  const g: Gwt = { given: [], when: [], then: [] };
  let at: keyof Gwt | undefined;
  for (const [word, text] of steps) {
    const w = word.toLowerCase();
    if (w === 'given' || w === 'when' || w === 'then') at = w;
    if (at && text) g[at].push(text.replace(/[,.;]\s*$/, '').trim());
  }
  return g.when.length && g.then.length ? g : undefined;
}

/** "Given a, when b, then c" on one line. */
function inline(text: string): [string, string][] | undefined {
  const m = text.match(/^(?:given\s+(.+?)[,;.]?\s+)?when\s+(.+?)[,;.]?\s+then\s+(.+)$/i);
  if (!m) return undefined;
  const more = (first: string, body: string): [string, string][] => body.split(/[,;]\s+and\s+(?=I\s|the\s)/i).map((s, i) => [i ? 'and' : first, s]);
  return [...(m[1] ? more('given', m[1]) : []), ...more('when', m[2]!), ...more('then', m[3]!)];
}

function criteria(lines: string[]): Criterion[] {
  const found: { label?: string; text: string[]; steps: [string, string][] }[] = [];
  let cur: (typeof found)[number] | undefined;
  let blank = false;
  const open = (label?: string): void => { found.push((cur = { ...(label && { label }), text: [], steps: [] })); };
  for (const raw of lines) {
    if (!raw) { blank = true; continue; }
    if (/^\|?[\s:|-]+\|?$/.test(raw)) continue;
    let l = raw;
    let fresh = false;
    if (l.startsWith('|')) {
      const cells = l.split('|').map((c) => c.trim()).filter(Boolean);
      const body = cells.reduce((a, b) => (b.length > a.length ? b : a), '');
      if (/^(criteri(?:a|on)|description|acceptance criteri(?:a|on)|text)$/i.test(body)) continue;
      const id = cells.find((c) => /^AC[- ]?\d+$/i.test(c));
      l = id ? `${id}: ${body}` : body;
      fresh = true;
    }
    const bullet = l.match(/^(?:[-*•+]|\d+[.)]|\(\d+\))\s+(.+)$/);
    if (bullet) { l = bullet[1]!; fresh = true; }
    const head = heading(l);
    if (head) { if (/^(gherkin|scenarios?$|happy path|positive|negative|edge|error)/i.test(head)) { blank = true; continue; } l = head; }
    const label = l.match(/^(AC[- ]?\d+(?:\.\d+)?)\s*[:.)–-]\s*(.*)$/i) ?? l.match(/^(AC[- ]?\d+)$/i);
    if (label) { open(label[1]!.toUpperCase().replace(/[- ]/, '')); l = label[2] ?? ''; fresh = false; blank = false; if (!l) continue; }
    const scenario = l.match(/^scenario(?:[_ ]?(?:outline|name|\d+))*\s*[:–-]\s*(.*)$/i);
    if (scenario) { if (!cur || cur.steps.length || cur.text.length) open(); cur!.text.push(scenario[1]!); blank = false; continue; }
    const step = l.match(STEP);
    const line = inline(l);
    if (line) { if (!cur || cur.steps.length || (cur.text.length && fresh)) open(); cur!.steps.push(...line); }
    // A sentence can also start with "When": only treat it as a step when the block has a Given or a Then.
    else if (step && (cur?.steps.length || /^given$/i.test(step[1]!) || (/^when$/i.test(step[1]!) && !/[,;]\s/.test(step[2]!)))) {
      const first = /^given$/i.test(step[1]!) || (/^when$/i.test(step[1]!) && cur?.steps.some(([w]) => /^then$/i.test(w)));
      if (!cur || (first && cur.steps.length) || (fresh && cur.text.length && !cur.steps.length)) open();
      cur!.steps.push([step[1]!, step[2]!.replace(/^(given|when|then)\s+/i, '')]);
    } else if (fresh || !cur || (blank && !cur.steps.length)) { open(); cur!.text.push(l); }
    // A paragraph after the steps is a note, not part of the last step.
    else if (cur.steps.length) { if (blank) continue; cur.steps.at(-1)![1] += ` ${l}`; }
    else cur.text.push(l);
    blank = false;
  }
  const used = new Set(found.map((f) => f.label));
  let n = 0;
  const next = (): string => { do n++; while (used.has(`AC${n}`)); return `AC${n}`; };
  return found.filter((f) => f.text.length || f.steps.length).map((f) => {
    const gwt = gwtOf(f.steps);
    const steps = f.steps.map(([w, t]) => `${w.toLowerCase()} ${t}`).join(' ');
    return { id: f.label ?? next(), text: [f.text.join(' '), steps && steps[0]!.toUpperCase() + steps.slice(1)].filter(Boolean).join(f.steps.length ? ': ' : ' ').replace(/\s+/g, ' ').trim(), ...(gwt && { gwt }) };
  });
}

const ROLE = /^as an?\s+(.+?)(?:,?\s+(?=I\s+(?:want|need|can|would|should|must)\b)|[,.]?$)/i;

/** Reads one or more user stories from a file. A new story starts at each "As a ...". */
export function parseStories(text: string): Story[] {
  const lines = plain(text);
  const roles = lines.flatMap((l, i) => (ROLE.test(l.replace(/^[-*•+]\s+/, '')) ? [i] : []));
  const starts = roles.length > 1 ? roles.map((r, i) => {
    // Take the heading just above the narrative with it.
    let s = r;
    while (s > 0 && s - 1 > (roles[i - 1] ?? -1) && (lines[s - 1] === '' || (heading(lines[s - 1]!) && !AC_HEADING.test(heading(lines[s - 1]!)!)))) s--;
    return i === 0 ? 0 : s;
  }) : [0];
  return starts.map((s, i) => parseOne(lines.slice(s, starts[i + 1])));
}

function parseOne(lines: string[]): Story {
  const r = lines.findIndex((l) => ROLE.test(l.replace(/^[-*•+]\s+/, '')));
  const heads = lines.slice(0, r < 0 ? undefined : r).flatMap((l) => heading(l) ?? []).filter((h) => !AC_HEADING.test(h) && !/^(?:user )?stor(?:y|ies)$|^(?:description|narrative|summary)$/i.test(h));
  const name = heads.find((h) => /[A-Z][A-Z0-9]+-\d+/.test(h)) ?? heads.at(r < 0 ? 0 : -1) ?? lines.find((l) => l && !ROLE.test(l)) ?? 'Untitled story';
  const key = name.match(/^\[?([A-Z][A-Z0-9]+-\d+)\]?\s*[:–-]?\s*(.*)$/);

  // The narrative can be on one line or spread over several.
  let story: Pick<Story, 'role' | 'want' | 'benefit'> = {};
  let after = r + 1;
  if (r >= 0) {
    const part: string[] = [];
    let i = r;
    for (; i < lines.length && lines[i] !== undefined; i++) {
      const l = lines[i]!.replace(/^[-*•+]\s+/, '');
      if (i > r && (heading(l) || AC_HEADING.test(l) || /^(given|scenario|AC[- ]?\d)/i.test(l))) break;
      if (!l && /so that|in order to/i.test(part.join(' '))) break;
      if (!l && !/^(i\s|so that|in order)/i.test((lines[i + 1] ?? '').replace(/^[-*•+]\s+/, ''))) break;
      part.push(l);
    }
    after = i;
    const m = part.join(' ').replace(/\s+/g, ' ').match(/^as an?\s+(.+?),?\s+(?:I\s+(?:want|need|would like|wish)(?:\s+to)?|I\s+(?:can|should be able to|must be able to))\s+(.+?)(?:[,.]?\s+(?:so that|so|in order to|because)\s+(.+?))?[.]?$/i);
    const role = part.join(' ').match(ROLE)?.[1];
    story = { ...((m?.[1] ?? role) && { role: m?.[1] ?? role! }), ...(m?.[2] && { want: m[2] }), ...(m?.[3] && { benefit: m[3] }) };
  }

  const start = lines.findIndex((l) => AC_HEADING.test(heading(l) ?? l));
  let region = lines.slice(start >= 0 ? start + 1 : after);
  // Stop at the next section, such as Notes. "Scenario" and "AC2" headings belong to the criteria.
  const end = region.findIndex((l) => { const h = heading(l) ?? (/^[A-Z][\w ]{2,30}:$/.test(l) ? l : undefined); return h !== undefined && !/^(scenario|gherkin|AC[- ]?\d|happy path|positive|negative|edge|error)/i.test(h); });
  if (end >= 0) region = region.slice(0, end);
  if (start < 0) region = region.filter((l) => /^(?:[-*•+]|\d+[.)]|\|)\s*\S|^(?:scenario|given|when|then|and|but|AC[- ]?\d)\b/i.test(l) || l === '');
  let found = criteria(region);
  // Nothing in the usual place: look for Gherkin steps anywhere below the narrative.
  if (!found.some((c) => c.text)) found = criteria(lines.slice(after).filter((l) => /^(?:scenario\b.*[:–-]|(?:given|when|then|and|but)\b)/i.test(l))).filter((c) => c.gwt);
  return { ...(key && { key: key[1]! }), title: (key?.[2] || name).replace(/^(?:user )?story\s*\d*\s*[:–-]\s*/i, ''), ...story, criteria: found };
}
