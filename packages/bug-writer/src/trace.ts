import { strFromU8, unzipSync } from 'fflate';
import { isSecretName } from './secrets.js';

export interface Action { time: number; method: string; params: Record<string, any>; pageId?: string }
export interface NetworkCall { time: number; method: string; url: string; status: number; failure?: string; requestBody: string; responseBody: string; contentType: string; isApi: boolean; authHeaders: string[] }
export interface PageError { time: number; message: string; where: string }

export interface Trace {
  title: string;
  startedAt?: Date;
  browser: string;
  viewport: string;
  platform: string;
  baseURL: string;
  playwright: string;
  actions: Action[];
  network: NetworkCall[];
  errors: PageError[];
  /** First failure in the test, if the trace has one. */
  failure?: { time: number; message: string; location: string; method: string };
  moreFailures: number;
  /** The last picture of the page at or before the failure. */
  screenshot?: Uint8Array;
}

const ANSI = /\u001b\[[0-9;]*m/g;
type Event = Record<string, any>;

export function readTrace(zip: Uint8Array): Trace {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip);
  } catch {
    throw new Error('not a readable zip file');
  }
  const names = Object.keys(files).sort();
  const lines = (name: string): Event[] => strFromU8(files[name]!).split('\n').filter(Boolean).flatMap((l) => {
    // A crashed run can leave a half-written last line.
    try { return [JSON.parse(l) as Event]; } catch { return []; }
  });
  const traceFiles = names.filter((n) => n.endsWith('.trace'));
  if (traceFiles.length === 0) throw new Error('no Playwright trace inside this zip');

  const out: Trace = { title: '', browser: '', viewport: '', platform: '', baseURL: '', playwright: '', actions: [], network: [], errors: [], moreFailures: 0 };
  const frames: { time: number; file: string }[] = [];
  const failures: NonNullable<Trace['failure']>[] = [];
  let agent = '';

  for (const name of traceFiles) {
    const events = lines(name);
    const isRunner = name.endsWith('test.trace') || events[0]?.origin === 'testRunner';
    const open = new Map<string, Event>();
    const errorEvents: Event[] = [];

    for (const e of events) {
      if (e.type === 'context-options') {
        out.playwright ||= e.playwrightVersion ?? '';
        out.platform ||= e.platform ?? '';
        if (e.wallTime && (!out.startedAt || e.wallTime < out.startedAt.getTime())) out.startedAt = new Date(e.wallTime);
        if (!isRunner) {
          out.title ||= e.title ?? '';
          out.browser ||= e.browserName ?? '';
          out.baseURL ||= e.options?.baseURL ?? '';
          agent ||= e.options?.userAgent ?? '';
          const v = e.options?.viewport;
          if (v) out.viewport ||= `${v.width}×${v.height}${e.options.isMobile ? ' (mobile)' : ''}`;
        }
      } else if (e.type === 'before') {
        open.set(e.callId, e);
        if (!isRunner) out.actions.push({ time: e.startTime, method: e.method ?? '', params: e.params ?? {}, pageId: e.pageId });
      } else if (e.type === 'after' && e.error) {
        const start = open.get(e.callId);
        const message = String(e.error.message ?? e.error.error?.message ?? '').replace(ANSI, '');
        const top = (start?.stack ?? e.error.stack ?? [])[0];
        // Hooks and test.step wrappers repeat the error of the step inside them.
        if (message && !['hook', 'fixture', 'test.step'].includes(start?.method)) {
          failures.push({ time: start?.startTime ?? e.endTime, message, location: place(top), method: start?.method ?? '' });
        }
      } else if (e.type === 'error') errorEvents.push(e);
      else if (e.type === 'screencast-frame') {
        const file = e.sha1 ? `resources/${e.sha1}` : e.file;
        if (file) frames.push({ time: e.timestamp, file });
      } else if (e.type === 'console' && e.messageType === 'error') {
        out.errors.push({ time: e.time, message: e.text, where: e.location?.url ?? '' });
      } else if (e.type === 'event' && e.method === 'pageError') {
        const err = e.params?.error?.error ?? e.params?.error?.value ?? {};
        const at = String(err.stack ?? '').match(/https?:\/\/[^\s)]+/)?.[0] ?? e.params?.location?.url ?? '';
        out.errors.push({ time: e.time, message: `${err.name ? `${err.name}: ` : ''}${err.message ?? String(err)}`, where: at });
      }
    }
    // An error thrown by plain code in the test has no step of its own.
    const last = Math.max(0, ...events.map((e) => e.endTime ?? 0));
    for (const e of errorEvents) {
      const message = String(e.message ?? '').replace(ANSI, '');
      if (!failures.some((f) => f.message === message)) failures.push({ time: last, message, location: place(e.stack?.[0]), method: '' });
    }
  }

  for (const name of names.filter((n) => n.endsWith('.network'))) {
    for (const { snapshot: s } of lines(name)) {
      if (!s?.request) continue;
      const body = (part: any): string => {
        const file = part?._file ?? (part?._sha1 ? `resources/${part._sha1}` : '');
        const text = /json|text|xml|form/.test(part?.mimeType ?? '');
        return text ? (part?.text || (files[file] ? strFromU8(files[file]!) : '')) : '';
      };
      agent ||= s.request.headers?.find((h: any) => h.name.toLowerCase() === 'user-agent')?.value ?? '';
      const contentType = s.response?.content?.mimeType ?? '';
      const failure = s.response?._failureText;
      out.network.push({
        time: s._monotonicTime ?? 0, method: s.request.method, url: s.request.url, status: s.response?.status ?? -1, failure,
        authHeaders: (s.request.headers ?? []).map((h: any) => String(h.name).toLowerCase()).filter((h: string) => isSecretName(h)),
        requestBody: body(s.request.postData), responseBody: body(s.response?.content), contentType,
        isApi: s._resourceType ? ['fetch', 'xhr'].includes(s._resourceType) || !!s._apiRequest : /json|xml/.test(contentType) && !/svg|html/.test(contentType) || s.request.method !== 'GET',
      });
    }
  }

  // The same failure is logged by the browser side and by the runner. The runner's copy has the test location.
  const unique: typeof failures = [];
  for (const f of failures.sort((a, b) => a.time - b.time)) {
    const same = unique.find((u) => Math.abs(u.time - f.time) < 100 || firstLine(u.message) === firstLine(f.message));
    if (!same) unique.push(f);
    else if (!same.location && f.location) Object.assign(same, f, { time: same.time });
  }
  out.failure = unique[0];
  out.moreFailures = Math.max(0, unique.length - 1);

  out.browser = browserName(out.browser, agent);
  out.actions.sort((a, b) => a.time - b.time);
  out.network.sort((a, b) => a.time - b.time);
  out.errors.sort((a, b) => a.time - b.time);

  // A failed check waits before giving up, so take the picture from the end of that wait.
  const wait = Number(out.failure?.message.match(/(?:Timeout:?|Timed out|timeout)\s+(\d+)\s*ms/)?.[1] ?? 0);
  const until = out.failure ? out.failure.time + wait + 250 : Infinity;
  const usable = frames.filter((f) => files[f.file]).sort((a, b) => a.time - b.time);
  const shot = usable.filter((f) => f.time <= until).at(-1) ?? usable.at(-1);
  if (shot) out.screenshot = files[shot.file];
  return out;
}

const firstLine = (s: string): string => s.trim().split('\n')[0]!;
const place = (frame?: { file?: string; line?: number }): string => (frame?.file ? `${frame.file.replace(/\\/g, '/').split('/').slice(-2).join('/')}:${frame.line}` : '');

function browserName(name: string, agent: string): string {
  const version = agent.match(/(?:HeadlessChrome|Chrome|Firefox|Version)\/([\d.]+)/)?.[1]?.replace(/(\.0)+$/, '') ?? '';
  const nice = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' }[name] ?? name;
  return [nice, version].filter(Boolean).join(' ');
}
