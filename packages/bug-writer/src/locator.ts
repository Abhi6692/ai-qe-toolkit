/** Splits a Playwright selector on `>>`, ignoring any inside quotes. */
function parts(selector: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i]!;
    if (quote) {
      if (c === '\\') { current += c + (selector[++i] ?? ''); continue; }
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>' && selector[i + 1] === '>') { out.push(current.trim()); current = ''; i++; continue; }
    current += c;
  }
  out.push(current.trim());
  return out.filter(Boolean);
}

const ROLE_NAMES: Record<string, string> = {
  textbox: 'field', searchbox: 'search field', combobox: 'dropdown', listbox: 'list', img: 'image', spinbutton: 'number field',
  status: 'status message', alert: 'alert message', listitem: 'list item', menuitem: 'menu item', cell: 'table cell',
};

/** The text inside quotes, or the source of a /regex/. */
function quoted(s: string): string {
  const m = s.match(/^"((?:[^"\\]|\\.)*)"/);
  return m ? m[1]!.replace(/\\(.)/g, '$1') : s.replace(/[is]$/, '');
}

function describePart(p: string): string {
  let m: RegExpMatchArray | null;
  if ((m = p.match(/^internal:role=([\w-]+)(.*)$/))) {
    const role = ROLE_NAMES[m[1]!] ?? m[1]!;
    const name = m[2]!.match(/\[name=("(?:[^"\\]|\\.)*"|\/.*\/)[a-z]*\]/);
    return name ? `the "${quoted(name[1]!)}" ${role}` : `the ${role}`;
  }
  if ((m = p.match(/^internal:label=(.*)$/))) return `the "${quoted(m[1]!)}" field`;
  if ((m = p.match(/^(?:internal:)?text=(.*)$/))) return `"${quoted(m[1]!)}"`;
  if ((m = p.match(/^internal:testid=\[[\w-]+=("(?:[^"\\]|\\.)*").*\]$/))) return `the "${quoted(m[1]!)}" element`;
  if ((m = p.match(/^internal:attr=\[(\w+)=("(?:[^"\\]|\\.)*").*\]$/))) {
    const kind = { placeholder: 'field', alt: 'image' }[m[1]!] ?? 'element';
    return `the "${quoted(m[2]!)}" ${kind}`;
  }
  return `\`${p}\``;
}

/** Turns a selector into words a tester would use: `the "Place order" button`. */
export function describeLocator(selector: string): string {
  let words = '';
  const all = parts(selector);
  for (const [i, p] of all.entries()) {
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^nth=(-?\d+)$/))) {
      const n = Number(m[1]);
      words += n === -1 ? ' (the last one)' : ` (number ${n + 1})`;
    } else if ((m = p.match(/^internal:has-text=(.*)$/))) words += ` that contains "${quoted(m[1]!)}"`;
    else if (p === 'internal:control=enter-frame') words = words.replace(/^.*$/, `the embedded page (\`${all[i - 1]}\`)`);
    else if (/^(internal:(has|has-not|and|or|describe|has-not-text)=|visible=)/.test(p)) continue;
    else words = words ? `${describePart(p)} in ${words}` : describePart(p);
  }
  return words || `\`${selector}\``;
}
