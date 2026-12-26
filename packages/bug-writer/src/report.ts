import { describeLocator } from './locator.js';
import { isSecretName, Redactor } from './secrets.js';
import type { Action, NetworkCall, Trace } from './trace.js';

export interface BugReport {
  title: string;
  test: string;
  steps: string[];
  expected: string;
  actual: string;
  /** Set when the failure looks like a problem in the test rather than the product. */
  caution?: string;
  requests: { summary: string; curl?: string; request?: string; response?: string }[];
  errors: string[];
  environment: [string, string][];
  moreFailures: number;
  hasScreenshot: boolean;
  /** The raw failure message, trimmed. */
  failure: string;
  /** True when expected and actual could not be put into words, so the message itself is shown. */
  showFailure: boolean;
}

const short = (s: string, max: number): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};
const times = (n: string): string => (n === '1' ? 'once' : `${n} times`);
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function buildReport(trace: Trace): BugReport {
  const redact = new Redactor();
  for (const a of trace.actions) {
    if (['fill', 'type', 'pressSequentially'].includes(a.method) && isSecretName(describeLocator(a.params.selector ?? ''))) redact.learn(a.params.value ?? a.params.text);
  }
  for (const n of trace.network) { redact.learnFromBody(n.requestBody); redact.learnFromBody(n.responseBody); }

  const end = trace.failure?.time ?? Infinity;
  const done = trace.actions.filter((a) => a.time <= end + 50 && toStep(a, trace.baseURL));
  // The step that failed is the last one, but only if the message names the same kind of action.
  const failedAction = failedMethod(trace.failure?.message) === done.at(-1)?.method ? done.at(-1) : undefined;
  const steps = dedupe(done.map((a) => redact.text(toStep(a, trace.baseURL)!)));
  const lastAction = done.at(-1);
  const lastStart = lastAction?.time ?? 0;
  const cause = failedAction ? done.at(-2) : lastAction;
  const trigger = cause ? after(cause, trace.baseURL) : '';

  // Loading assets and favicons is noise. A failed call or an API call in the last step is evidence.
  const isNoise = (n: NetworkCall): boolean => /\/favicon\.ico(\?|$)/.test(n.url);
  const failed = trace.network.filter((n) => !isNoise(n) && (n.status >= 400 || n.failure));
  const inLastStep = (time: number): boolean => time >= lastStart;
  const apiInLastStep = trace.network.filter((n) => n.isApi && inLastStep(n.time) && !failed.includes(n));
  const calls = [...failed.sort((a, b) => Number(inLastStep(b.time)) - Number(inLastStep(a.time))), ...apiInLastStep].slice(0, 5);

  const errors = trace.errors.filter((e) => !/^Failed to load resource/.test(e.message));
  const lateError = errors.find((e) => inLastStep(e.time));
  const lateFailure = failed.find((n) => inLastStep(n.time));

  const { expected, actual, symptom } = explain(trace, failedAction);
  const actualParts = [actual];
  if (lateFailure) actualParts.push(`${lateFailure.method} ${path(lateFailure.url)} ${lateFailure.failure ? `failed: ${lateFailure.failure}` : `returned ${lateFailure.status}`}.`);
  if (lateError) actualParts.push(`The browser console shows "${short(lateError.message, 160)}".`);

  let title = symptom;
  if (lateFailure && !lateFailure.failure && lateFailure.status >= 500) title = `${lateFailure.method} ${pathOnly(lateFailure.url)} returns ${lateFailure.status}`;
  else if (lateError) title = `"${short(lateError.message, 80)}"`;

  const env: [string, string][] = [
    ['Browser', trace.browser], ['Screen', trace.viewport], ['URL', trace.baseURL || origin(trace)],
    ['Run on', [platformName(trace.platform), trace.startedAt?.toISOString().replace(/T(\d\d:\d\d).*/, ' $1 UTC')].filter(Boolean).join(', ')],
    ['Test', trace.failure?.location ?? ''], ['Playwright', trace.playwright],
  ];

  return {
    title: redact.text(upper([title || 'Unexpected behaviour', trigger].filter(Boolean).join(' '))),
    test: redact.text(trace.title.replace(/^\S+:\d+ › /, '')),
    steps,
    expected: redact.text(expected),
    actual: redact.text(actualParts.filter(Boolean).join(' ')),
    caution: caution(trace),
    requests: calls.map((n) => ({
      summary: redact.text(`${n.method} ${path(n.url)} → ${n.failure ?? (n.status === -1 ? 'no response' : n.status)}`),
      request: n.requestBody ? short(redact.body(n.requestBody), 600) : undefined,
      response: n.responseBody ? short(redact.body(n.responseBody), 600) : undefined,
      curl: failed.includes(n) ? curl(n, redact) : undefined,
    })),
    errors: [...new Set(errors.map((e) => redact.text(short(e.message, 300) + (e.where ? ` (${e.where})` : ''))))].slice(0, 5),
    environment: env.filter(([, v]) => v).map(([k, v]) => [k, redact.text(v)]),
    moreFailures: trace.moreFailures,
    hasScreenshot: !!trace.screenshot,
    showFailure: !!trace.failure && !expected,
    failure: redact.text(trace.failure ? trace.failure.message.split(/\nCall log:/)[0]!.trim() : '').slice(0, 1200),
  };
}

/** One user action in plain words, or undefined for things a person does not do. */
function toStep(a: Action, baseURL: string): string | undefined {
  const p = a.params;
  const target = p.selector ? describeLocator(p.selector) : '';
  const value = (v: unknown): string => (isSecretName(target) ? '[hidden]' : `"${short(String(v ?? ''), 120)}"`);
  switch (a.method) {
    case 'goto': return `Open ${resolveUrl(String(p.url), baseURL)}`;
    case 'reload': return 'Reload the page';
    case 'goBack': return 'Go back in the browser';
    case 'goForward': return 'Go forward in the browser';
    case 'click': case 'tap': return `${p.button === 'right' ? 'Right-click' : p.clickCount === 2 ? 'Double-click' : a.method === 'tap' ? 'Tap' : 'Click'} ${target}`;
    case 'dblclick': return `Double-click ${target}`;
    case 'hover': return `Hover over ${target}`;
    case 'fill': case 'type': return (p.value ?? p.text) === '' ? `Clear ${target}` : `Enter ${value(p.value ?? p.text)} in ${target}`;
    case 'press': return `Press ${p.key} in ${target}`;
    case 'keyboardPress': return `Press ${p.key}`;
    case 'keyboardType': case 'keyboardInsertText': return `Type "${short(String(p.text ?? ''), 120)}"`;
    case 'check': return `Tick ${target}`;
    case 'uncheck': return `Untick ${target}`;
    case 'selectOption': {
      const chosen = (p.options ?? []).map((o: any) => o.label ?? o.valueOrLabel ?? o.value ?? (o.index !== undefined ? `option ${o.index + 1}` : '')).filter(Boolean).join(', ');
      return `Choose ${chosen ? value(chosen) : 'an option'} in ${target}`;
    }
    case 'setInputFiles': {
      const files = [...(p.localPaths ?? []), ...(p.payloads ?? []).map((f: any) => f.name)].map((f: string) => String(f).split(/[\\/]/).pop());
      return `Upload ${files.length ? files.map((f) => `"${f}"`).join(', ') : 'a file'} to ${target}`;
    }
    case 'dragAndDrop': return `Drag ${describeLocator(p.source ?? '')} to ${describeLocator(p.target ?? '')}`;
    case 'fetch': return p.url ? `Send ${p.method ?? 'GET'} ${resolveUrl(String(p.url), baseURL)}` : undefined;
    default: return undefined;
  }
}

/** The last action as a subordinate clause for the title. */
function after(a: Action, baseURL: string): string {
  const step = toStep(a, baseURL)!;
  if (a.method === 'goto') return `on ${pathOnly(resolveUrl(String(a.params.url), baseURL))}`;
  const verb = { Click: 'clicking', Enter: 'entering', Clear: 'clearing', Press: 'pressing', Tick: 'ticking', Untick: 'unticking', Choose: 'choosing', Upload: 'uploading', Hover: 'hovering', Drag: 'dragging', Send: 'sending', Reload: 'reloading', Type: 'typing', Tap: 'tapping', Go: 'going' }[step.split(' ')[0]!];
  return verb ? `after ${verb} ${step.slice(step.indexOf(' ') + 1)}` : '';
}

/** The trace's name for the action in a message such as "locator.click: Timeout 1200ms exceeded". */
function failedMethod(message = ''): string | undefined {
  const name = message.match(/^(?:\w*Error: )?(?:locator|page|frame|elementHandle|keyboard|apiRequestContext)\.(\w+): /)?.[1];
  if (!name) return undefined;
  if (['get', 'post', 'put', 'patch', 'delete', 'head'].includes(name)) return 'fetch';
  return { pressSequentially: 'type', dragTo: 'dragAndDrop', waitFor: 'waitForSelector', setChecked: 'check' }[name] ?? name;
}

/** Turns the failure message into expected and actual sentences. */
function explain(trace: Trace, failedAction?: Action): { expected: string; actual: string; symptom: string } {
  if (!trace.failure) return { expected: '', actual: '', symptom: '' };
  const message = trace.failure.message;
  const field = (name: string): string | undefined => message.match(new RegExp(`^\\s*${name}[^:\\n]*:[ \\t]*(.+)$`, 'mi'))?.[1]?.trim();

  if (failedAction) {
    const step = toStep(failedAction, trace.baseURL)!;
    const target = failedAction.params.selector ? describeLocator(failedAction.params.selector) : 'the page';
    const seconds = message.match(/Timeout (\d+)ms/)?.[1];
    const reason = /intercepts pointer events/.test(message) ? 'Something else covers it.' : /not visible/.test(message) ? 'It is on the page but not visible.'
      : /not enabled|disabled/.test(message) ? 'It stays disabled.' : /strict mode violation/.test(message) ? 'More than one element matches.' : /waiting for/.test(message) ? 'It never appears.' : '';
    return {
      expected: `This step works: ${step}`,
      actual: `The step could not be completed${seconds ? ` within ${Number(seconds) / 1000} seconds` : ''}. ${reason || short(message.split('\n')[0]!, 200)}`,
      symptom: failedAction.method === 'goto' ? `${pathOnly(resolveUrl(String(failedAction.params.url), trace.baseURL))} does not open` : failedAction.method === 'fetch' ? `${step.slice(5)} fails` : `Cannot use ${target}`,
    };
  }

  if (failedMethod(message) === 'waitForSelector') {
    const wait = trace.actions.filter((a) => a.method === 'waitForSelector' && a.time <= trace.failure!.time + 100).at(-1);
    if (wait) {
      const target = upper(describeLocator(wait.params.selector ?? ''));
      const gone = ['hidden', 'detached'].includes(wait.params.state);
      return { expected: `${target} ${gone ? 'disappears' : 'appears'}.`, actual: `${target} ${gone ? 'stays on the page' : 'never appears'}.`, symptom: `${target} ${gone ? 'does not disappear' : 'does not appear'}` };
    }
  }
  if (/Test timeout of \d+ms exceeded/.test(message)) {
    return { expected: 'The test finishes in time.', actual: short(message.split('\n')[0]!, 200), symptom: 'Test ran out of time' };
  }

  const matcher = message.match(/\)?\.(?:not\.)?(to[A-Z]\w+)/)?.[1] ?? '';
  const not = /\.not\.to[A-Z]/.test(message.split('\n')[0]!);
  const check = trace.actions.filter((a) => a.method === 'expect' && a.time <= trace.failure!.time + 100).at(-1);
  const target = check?.params.selector && field('Locator') ? describeLocator(check.params.selector) : '';
  const want = field('Expected');
  const got = field('Received');
  const missing = /element\(s\) not found/.test(message);
  const on = target || 'the checked value';

  const phrase: Record<string, [string, string]> = {
    toBeVisible: ['is visible', 'is not visible'], toBeHidden: ['is hidden', 'is still visible'], toBeEnabled: ['is enabled', 'is disabled'],
    toBeDisabled: ['is disabled', 'is enabled'], toBeChecked: ['is ticked', 'is not ticked'], toBeEmpty: ['is empty', 'is not empty'], toBeFocused: ['has focus', 'does not have focus'],
  };
  if (phrase[matcher]) {
    const [yes, no] = phrase[matcher]!;
    const wrong = missing ? 'is missing from the page' : not ? yes : no;
    return { expected: `${upper(on)} ${not ? no : yes}.`, actual: `${upper(on)} ${wrong}.`, symptom: `${upper(on)} ${wrong}` };
  }
  if (missing) return { expected: `${upper(on)} ${matcher === 'toHaveCount' ? 'appears' : `shows ${want ?? 'the right value'}`}.`, actual: `${upper(on)} is missing from the page.`, symptom: `${upper(on)} is missing` };
  if (want !== undefined && got !== undefined) {
    if (matcher === 'toHaveCount') return { expected: `${upper(on)} appears ${times(want)}.`, actual: `${upper(on)} appears ${times(got)}.`, symptom: `${upper(on)} appears ${times(got)} instead of ${want}` };
    const kind = { toHaveURL: 'The page address', toHaveTitle: 'The page title' }[matcher] ?? upper(on);
    const attribute = /^toHaveAttribute/.test(matcher) ? check?.params.expressionArg : undefined;
    const verb = attribute ? `has ${attribute} set to` : /^toHave(URL|Title|Value)|^to(Be|Equal|StrictEqual)$/.test(matcher) || !target ? 'is' : 'shows';
    const empty = got === '""';
    const pattern = /pattern/i.test(message.match(/^\s*Expected[^:\n]*:/m)?.[0] ?? '');
    const wanted = pattern ? `text matching ${want}` : want.replace(/^not /, '');
    const verbNot = not ? (verb === 'is' ? 'is not' : verb === 'shows' ? 'does not show' : `does not have ${attribute} set to`) : pattern && verb === 'is' ? 'matches' : verb;
    return {
      expected: `${kind} ${verbNot} ${verbNot === 'matches' ? want : wanted}.`,
      actual: `${kind} ${empty ? (verb === 'shows' ? 'stays empty' : 'is empty') : `${verb} ${got}`}.`,
      symptom: empty ? `${kind} ${verb === 'shows' ? 'stays empty' : 'is empty'}` : not ? `${kind} should not ${verb === 'shows' ? 'show' : verb === 'is' ? 'be' : 'have'} ${got}` : `${kind} ${verb} ${got} instead of ${wanted}`,
    };
  }
  if (matcher) return { expected: '', actual: 'A checked value is not what the test expects. The difference is under Evidence.', symptom: 'A checked value is wrong' };
  return { expected: '', actual: `The test stopped with an error: ${short(message.split('\n')[0]!.replace(/^Error: /, ''), 300)}`, symptom: short(message.split('\n')[0]!.replace(/^Error: /, ''), 100) };
}

function caution(trace: Trace): string | undefined {
  const m = trace.failure?.message ?? '';
  if (!trace.failure) return 'This trace has no failed check. Fill in what you expected and what went wrong.';
  if (/strict mode violation/.test(m)) return 'The locator matches more than one element. This is usually a problem in the test, not the product.';
  if (/ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|ENOTFOUND/.test(m)) return 'The app could not be reached. Check the environment before filing this.';
  if (/Test timeout of \d+ms exceeded/.test(m)) return 'The whole test ran out of time. The last step below may not be the cause.';
  if (/Target (page|closed)|has been closed|browser has disconnected/i.test(m)) return 'The browser closed during the test. Check for a crash or a test problem before filing this.';
  if (failedMethod(m) && /waiting for/.test(m) && !/not visible|not enabled|intercepts/.test(m)) return 'The test could not find an element. Check that the page did not simply change its wording or layout.';
  return undefined;
}

function curl(n: NetworkCall, redact: Redactor): string {
  const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
  const args = [`curl -i -X ${n.method} ${quote(redact.text(n.url))}`];
  for (const h of n.authHeaders) args.push(`-H ${quote(`${h}: <your ${h === 'cookie' ? 'cookie' : 'token'}>`)}`);
  if (n.requestBody) {
    const type = /^\s*[[{]/.test(n.requestBody) ? 'application/json' : 'application/x-www-form-urlencoded';
    args.push(`-H ${quote(`content-type: ${type}`)}`, `-d ${quote(redact.body(n.requestBody).slice(0, 2000))}`);
  }
  return args.join(' \\\n  ');
}

const path = (url: string): string => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };
const pathOnly = (url: string): string => path(url).split('?')[0]!;
const resolveUrl = (url: string, base: string): string => { try { return new URL(url, base || undefined).href; } catch { return url; } };
const origin = (t: Trace): string => { const u = t.network[0]?.url; try { return u ? new URL(u).origin : ''; } catch { return ''; } };
const platformName = (p: string): string => ({ linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[p] ?? p);
const dedupe = (steps: string[]): string[] => steps.filter((s, i) => s !== steps[i - 1] || !/^Open /.test(s));

export function toMarkdown(r: BugReport, screenshot?: string): string {
  const fence = (lang: string, body: string): string => { const ticks = '`'.repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${ticks}${lang}\n${body}\n${ticks}`; };
  const out = [`# ${r.title}`, ''];
  if (r.caution) out.push(`> **Check first:** ${r.caution}`, '');
  out.push('## Steps to reproduce', '', ...(r.steps.length ? r.steps.map((s, i) => `${i + 1}. ${s}`) : ['_No user actions were recorded._']), '');
  out.push('## Expected', '', r.expected || '_Fill this in._', '', '## Actual', '', r.actual || '_Fill this in._', '');
  if (screenshot) out.push(`![The page when it failed](${screenshot})`, '');
  if (r.requests.length || r.errors.length || r.showFailure) {
    out.push('## Evidence', '');
    if (r.showFailure) out.push(fence('text', r.failure), '');
    for (const q of r.requests) {
      out.push(`**${q.summary}**`, '');
      if (q.request) out.push(`Sent: ${inline(q.request)}`, '');
      if (q.response) out.push(`Received: ${inline(q.response)}`, '');
      if (q.curl) out.push(fence('bash', q.curl), '');
    }
    if (r.errors.length) out.push('**Browser errors**', '', ...r.errors.map((e) => `- ${inline(e)}`), '');
  }
  out.push('## Environment', '', '| | |', '|---|---|', ...r.environment.map(([k, v]) => `| ${k} | ${v.replace(/\|/g, '\\|')} |`), '');
  out.push('## Add before filing', '', '- [ ] Severity and priority', '- [ ] Build or version', '- [ ] Does it happen every time?', `- [ ] Check ${r.hasScreenshot ? 'the text and the screenshot' : 'the text'} for private data`, '');
  if (r.test) out.push(`Found by the test "${r.test}".${r.moreFailures ? ` It has ${r.moreFailures} more failed check${r.moreFailures > 1 ? 's' : ''}, not covered here.` : ''}`, '');
  return out.join('\n');
}

const inline = (s: string): string => { const t = '`'.repeat(Math.max(1, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1))); return t.length > 1 ? `${t} ${s} ${t}` : `${t}${s}${t}`; };
