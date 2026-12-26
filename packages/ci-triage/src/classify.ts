import type { Failure } from './junit.js';
import { type Change, type Hunk, changeFor } from './diff.js';
import { type Frame, frames } from './frames.js';

export type Cause = 'app' | 'test' | 'environment' | 'flaky' | 'unsure';
export interface Verdict {
  cause: Cause;
  /** When unsure: what it could still be. */
  between?: Cause[];
  why: string;
  next: string;
  evidence: string;
  /** Failures with the same key most likely share one root cause. */
  key: string;
}

interface Rule { pattern: RegExp; why: string; next: string; key?: string }

/** Each of these names the broken thing outright, so they win over everything else. */
const ENVIRONMENT: Rule[] = [
  { pattern: /ECONNREFUSED|ERR_CONNECTION_(REFUSED|RESET|CLOSED|TIMED_OUT)|Connection refused|ConnectionRefusedError|NS_ERROR_CONNECTION_REFUSED/, why: 'Nothing answered at the address the tests call', next: 'Check that the app or service started before the tests, and that the address and port are right.' },
  { pattern: /ENOTFOUND|EAI_AGAIN|getaddrinfo|ERR_NAME_NOT_RESOLVED|UnknownHostException|Name or service not known|Temporary failure in name resolution/, why: 'A host name could not be found', next: 'Check the base URL and the DNS or VPN of the runner.' },
  { pattern: /ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|Network is unreachable|NoRouteToHost/, why: 'The runner has no working network', next: 'Check the network of the runner or container.' },
  { pattern: /EADDRINUSE|Address already in use/i, why: 'The port is already taken', next: 'Stop the process left over from another run, or use a free port.' },
  { pattern: /ENOSPC|No space left on device|Disk quota exceeded/i, why: 'The runner disk is full', next: 'Free space on the runner, or clean old artifacts and caches.' },
  { pattern: /EROFS|Read-only file system/i, why: 'The runner cannot write to its disk', next: 'Check the volume mounts and the temp folder of the runner.' },
  { pattern: /EMFILE|ENFILE|Too many open files/i, why: 'The runner ran out of open files', next: 'Raise the open files limit, or run fewer workers.' },
  { pattern: /ENOMEM|heap out of memory|OutOfMemoryError|Cannot allocate memory|MemoryError\b/, why: 'The runner ran out of memory', next: 'Run fewer workers or use a bigger runner. If it started with this change, look for a memory leak.' },
  { pattern: /browserType\.launch|Executable doesn't exist|executable doesn't exist|error while loading shared libraries|SessionNotCreated|session not created|DevToolsActivePort|cannot find Chrome binary|unable to obtain .*driver/i, why: 'The browser did not start', next: 'Install the browser and its system libraries on the runner, for example npx playwright install --with-deps.', key: 'browser' },
  { pattern: /self[- ]signed certificate|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|ERR_CERT_|CERTIFICATE_VERIFY_FAILED|SSLHandshakeException/, why: 'The TLS certificate was rejected', next: 'Fix the certificate or the trust store of the environment. Do not switch the check off in tests.' },
  { pattern: /\b(502|503|504)\b.{0,40}(Bad Gateway|Service (Temporarily )?Unavailable|Gateway Time-?out)|(Bad Gateway|Service (Temporarily )?Unavailable|Gateway Time-?out)|status(?: code)?:? (502|503|504)\b/i, why: 'The gateway answered, but the service behind it did not', next: 'Check the deployment and the gateway logs.' },
];

/** A package that is not installed. Relative paths are the project's own files, so they do not count. */
const MISSING = [
  /Cannot find (?:module|package) '([^'./\\][^']*)'/, /Failed to resolve import "([^"./\\][^"]*)"/, /Failed to load url ([\w@][\w@/.-]*) \(resolved id/,
  /No module named '([\w.]+)'/, /NoClassDefFoundError: ([\w/$]+)/, /ClassNotFoundException: ([\w.$]+)/,
];
const ASSERTION = /AssertionError|AssertionFailedError|ComparisonFailure|MultipleFailuresError|\bexpect\(|DID NOT RAISE|\bexpected\b.{0,300}\b(to|but|got|received|found|not)\b|Expected( value| pattern| string)?.{0,20}:|^assert\b|^E\s+assert\b/ims;
/** The test itself names something that does not exist. */
const BAD_NAME = /(\S+) is not a function|(\S+) is not defined\b|name '(\w+)' is not defined|object has no attribute '(\w+)'|module '[\w.]+' has no attribute '(\w+)'|fixture '(\w+)' not found|got an unexpected keyword argument '(\w+)'|NoSuchMethodError/;
/** The value was empty, so the fault may be in whatever produced it. */
const EMPTY_VALUE = /'?NoneType'?|of (undefined|null)\b|(undefined|null) is not|is null\b|NullPointerException/;
const WAITING = /Timeout|timed out|waiting for|element\(s\) not found|NoSuchElement|no such element|Unable to locate|not (visible|clickable|interactable)|StaleElement|strict mode violation/i;

/** Only the words of the error: no stack, no quoted source code, no expected value. */
export function errorText(f: Failure): string {
  const body = f.body.split('\n').filter((l) => !/^\s*(at |❯ |>?\s*\d+ ?\||\||\d+\) )/.test(l));
  const python = body.filter((l) => /^E\s/.test(l));
  return [f.type, f.message, ...(python.length ? python : body)].filter(Boolean).join('\n').slice(0, 20000);
}
const withoutExpected = (t: string): string => t.split('\n').filter((l) => !/^\s*(Expected\b|[-+]\s*Expected)/.test(l)).join('\n');

function firstLine(t: string, re?: RegExp): string {
  const lines = t.split('\n').map((l) => l.replace(/^E\s+/, '').trim()).filter((l) => l && !/^(collection failure|Error|failed|AssertionError|TypeError|java\.lang\.\w+|org\.\S+)$/.test(l) && !/^[─⎯\s]+$/.test(l) && !/─{5,}/.test(l));
  return ((re && lines.find((l) => re.test(l))) ?? lines[0] ?? '').slice(0, 300);
}

/** Error text with ids, numbers and values taken out, so the same problem reads the same in every test. */
export const shape = (s: string): string => s
  .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '<url>').replace(/(["'`])(?:(?!\1).){0,300}\1/g, '<text>').replace(/0x[\da-f]+|\b[\da-f]{8,}\b/gi, '<id>').replace(/\d+/g, '<n>').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 160);

const at = (fr: Frame): string => `${fr.file.split('/').slice(-2).join('/')}:${fr.line}`;
/** A changed line counts when it is at the failing line, a little above it, or inside the statement that starts there. */
const ABOVE = 15;
const BELOW = 3;
const touches = (h: Hunk, line: number): boolean => line >= h.from - BELOW && line <= h.to + ABOVE;

function changedTest(stack: Frame[], changes: Change[]): { frame: Frame; hunk: Hunk; isNew: boolean } | undefined {
  for (const frame of stack.filter((x) => x.test)) {
    const c = changeFor(changes, frame.file);
    const hunk = c?.hunks.find((h) => touches(h, frame.line));
    if (c && hunk) return { frame, hunk, isNew: c.isNew || (hunk.removed === 0 && hunk.added > 2) };
  }
  return undefined;
}

/** wholeRun: nearly every test in the run failed. */
export function classify(f: Failure, changes?: Change[], wholeRun = false): Verdict {
  const text = errorText(f);
  if (f.flaky) return { cause: 'flaky', why: 'It failed, then passed on a retry', next: 'Look for a race or shared data. A retry hides it, it does not fix it.', evidence: firstLine(text), key: `flaky ${f.where}` };

  // --- 1. Errors that name a broken environment
  const plain = withoutExpected(text);
  for (const r of ENVIRONMENT) {
    if (r.pattern.test(plain)) return { cause: 'environment', why: r.why, next: r.next, evidence: firstLine(plain, r.pattern), key: `env ${r.key ?? r.why}` };
  }
  for (const re of MISSING) {
    const m = plain.match(re);
    if (!m) continue;
    const name = m[1]!;
    const deps = changes?.find((c) => /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|requirements.*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|pom\.xml|build\.gradle(\.kts)?)$/.test(c.file));
    return { cause: 'environment', why: `"${name}" is not installed on the runner`, next: deps ? `This change edits ${deps.file}. Check that "${name}" is listed there and that the runner installs from it.` : `Check the install step and that "${name}" is in the dependency list.`, evidence: firstLine(plain, re), key: `missing ${name}` };
  }

  const stack = frames(f);
  const inner = stack[0];
  const assertion = ASSERTION.test(text);
  const evidence = firstLine(text, assertion ? undefined : /(Error|Exception)\b/) || (inner ? `${f.type || 'Failed'} at ${at(inner)}` : f.type);
  const looks = shape(evidence);
  const appChanged = changes?.filter((c) => c.code && !c.test && c.hunks.length) ?? [];

  // --- 2. The change touched the failing part of the test
  const t = changes && changedTest(stack, changes);
  if (t) {
    const key = `test ${t.frame.file}:${t.hunk.from}`;
    if (t.isNew && appChanged.length) return { cause: 'unsure', between: ['test', 'app'], why: 'A new test fails, and the app changed too', next: 'Check the expected result against the requirement first. A new test that fails may have found a bug.', evidence, key };
    return { cause: 'test', why: `This change edited the test at ${at(t.frame)}`, next: 'Check that edit first. If the new expectation is right, the app does not do it yet.', evidence, key };
  }

  // --- 3. The app itself threw the error
  if (inner && !inner.test && !assertion) {
    const c = changes && changeFor(changes, inner.file);
    return { cause: 'app', why: `The error was thrown in app code, at ${at(inner)}`, next: c ? `This change edited ${c.file}. Start there.` : 'Follow the call that led there. Check that the test sends valid input.', evidence, key: `app ${inner.file}:${inner.line}` };
  }
  if (/\b(status|code|got|received|returned|with)\b.{0,20}\b500\b|\b500\b.{0,10}"?Internal Server Error/i.test(plain) && !/to (?:be|equal) 500/.test(plain)) {
    return { cause: 'app', why: 'The app answered with a 500 error', next: 'Look in the server log for this request.', evidence: firstLine(plain, /500/), key: 'app 500' };
  }

  // --- 4. The test uses a name that does not exist
  if (inner?.test && !assertion && BAD_NAME.test(text) && !EMPTY_VALUE.test(text)) {
    const name = text.match(BAD_NAME)!.slice(1).find(Boolean) ?? '';
    const word = name.match(/[\w$]+$/)?.[0];
    const source = word && appChanged.find((c) => c.hunks.some((h) => new RegExp(`(^|[^\\w$])${word.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(h.gone)));
    if (source) return { cause: 'app', why: `This change touched "${word}" in ${source.file}, and the test still uses it`, next: 'If the rename or removal is intended, update the test. If not, restore it.', evidence: firstLine(text, BAD_NAME), key: `name ${name}` };
    return { cause: 'test', why: `The test uses "${name}", which does not exist`, next: 'Fix the name in the test. If the app renamed it on purpose, update the test. If not, that rename is the bug.', evidence: firstLine(text, BAD_NAME), key: `name ${name}` };
  }

  /** A wait that ended without ever seeing a value. With a value, it is a plain mismatch. */
  const stuck = WAITING.test(text) && !/^\s*Received/m.test(text);

  // --- 5. The log alone cannot settle it. The change sometimes can.
  if (appChanged.length && (assertion || inner)) {
    if (clockShift(text)) return { cause: 'unsure', between: ['environment', 'app'], why: 'The times differ by whole hours', next: 'Compare the time zone of the runner with the one the test was written for.', evidence, key: `clock ${looks}` };
    if (stuck && wholeRun) return { cause: 'unsure', between: ['environment', 'app'], why: 'Nearly every test is stuck waiting for the page', next: 'Open the page by hand or look at one screenshot. An error page from a proxy means the environment, a blank or broken page means this change.', evidence: firstLine(text, WAITING), key: 'stuck' };
    const own = stack.find((x) => x.test && changeFor(changes!, x.file)?.hunks.some((h) => h.removed && h.from < x.line));
    if (own) return { cause: 'unsure', between: ['test', 'app'], why: 'The app changed, and so did code further up in this test file', next: `Check the setup code in ${own.file.split('/').pop()} first, then the change in ${appChanged[0]!.file}.`, evidence, key: `value ${looks}` };
    const files = appChanged.map((c) => c.file);
    return { cause: 'app', why: 'The app changed and this part of the test did not', next: `Look at the change in ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}. If the new behaviour is wanted, update the test.`, evidence, key: `value ${looks}` };
  }
  if (assertion && clockShift(text)) return { cause: 'unsure', between: ['environment', 'app', 'test'], why: 'The times differ by whole hours', next: 'Compare the time zone of the runner with the one the test was written for.', evidence, key: `clock ${looks}` };
  if (stuck && wholeRun) return { cause: 'unsure', between: ['environment', 'app'], why: 'Nearly every test is stuck waiting for the page', next: 'Open the page by hand or look at one screenshot. An error page from a proxy means the environment, a blank or broken page means the app.', evidence: firstLine(text, WAITING), key: 'stuck' };
  if (stuck) return { cause: 'unsure', between: ['test', 'app', 'environment'], why: 'The page never got to the state the test waited for', next: 'Open the trace or screenshot. A normal page means an outdated locator, an error page means the app, a blank page means the environment.', evidence: firstLine(text, WAITING), key: `wait ${looks}` };
  if (assertion) return { cause: 'unsure', between: ['app', 'test'], why: 'The result is not what the test expects', next: 'Check the expected value against the requirement. The log cannot tell which side is wrong.', evidence, key: `value ${looks}` };
  if (inner?.test) return { cause: 'unsure', between: ['app', 'test'], why: `The test stopped at ${at(inner)}`, next: 'Check the value used on that line: did the app return nothing, or did the test set it up wrong?', evidence, key: `stop ${looks}` };
  return { cause: 'unsure', between: ['app', 'test', 'environment'], why: 'No known pattern matched', next: 'Read the full log of one of these tests.', evidence, key: `other ${looks}` };
}

/** Two timestamps that differ by whole hours point to a time zone. */
function clockShift(text: string): boolean {
  const times = [...new Set([...text.slice(0, 2000).matchAll(/\b(\d{4}-\d\d-\d\d)[T ](\d\d):(\d\d)(:\d\d)?/g)].map((m) => Date.parse(`${m[1]}T${m[2]}:${m[3]}${m[4] ?? ':00'}Z`)))];
  if (times.length !== 2) return false;
  const gap = Math.abs(times[0]! - times[1]!);
  return gap > 0 && gap <= 26 * 3600e3 && gap % 3600e3 === 0;
}
