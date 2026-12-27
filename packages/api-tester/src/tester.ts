import { type Req, type Res, type Target, curl, send, urlOf } from './http.js';
import type { Json, Op, Param, Schema, Spec } from './spec.js';
import { type Try, make, sized, tries } from './values.js';

export type Level = 'critical' | 'high' | 'medium' | 'low';
/** bug: the API breaks its own spec. question: cannot tell which side is wrong. spec: the spec leaves something out. */
export type Kind = 'bug' | 'question' | 'spec';
export interface Finding { level: Level; kind: Kind; title: string; expected: string; actual: string; curl: string; also: string[] }
export interface Untested { op: string; why: string }
export interface Result { requests: number; tested: string[]; findings: Finding[]; untested: Untested[] }
export interface Options extends Target {
  /** Ids or other values the user gave, by parameter name. */
  given: Record<string, string>;
  allowChanges: boolean;
  /** The data does not matter: any id may be changed or deleted, not only the ones this run created. */
  throwaway: boolean;
  maxPerOp: number;
}

interface Raw extends Finding { key: string; field?: string; accepted?: boolean }
interface Id { value: Json; from: 'given' | 'created' | 'listed' | 'example' | 'guess' }
const ORDER = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
/** Changing the account behind the login, or ending the session, can lock this run out. */
const ownAccount = (op: Op): boolean => (op.method !== 'GET' && op.method !== 'POST' && op.secured && !op.path.includes('{')) || (op.method !== 'GET' && /\/me(\/|$)|log-?out|sign-?out|revoke|password/i.test(op.path) && op.secured);
const RANK: Record<Level, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const nameOf = (op: Op): string => `${op.method} ${op.path}`;
const good = (r: Res): boolean => r.status >= 200 && r.status < 400;
const short = (s: string, n = 300): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}...` : t; };
const at = (v: Json, path: string): Json => path.split('.').reduce<Json>((o, k) => o?.[k], v);
const show = (v: Json): string => short(typeof v === 'string' ? `"${v}"` : JSON.stringify(v) ?? 'nothing', 40);
const pause = (ms: number): Promise<void> => new Promise((ok) => { setTimeout(ok, ms); });
const isObj = (x: Json): boolean => typeof x === 'object' && x !== null && !Array.isArray(x);

export class Tester {
  private raw: Raw[] = [];
  private untested: Untested[] = [];
  private tested = new Set<string>();
  private refused = new Map<string, number>();
  private missingStatus = new Map<string, { ops: Set<string>; first: Raw }>();
  private requests = 0;
  private statuses = new Set<number>();
  /** Numbers in made-up names and emails. Each run starts somewhere else, so a second run does not repeat the first. */
  private n = Math.floor(Math.random() * 1_600_000) + 46_656;
  private making = new Set<Op>();
  private accepted = new Map<Op, Req>();
  private down = false;

  constructor(private spec: Spec, private o: Options) {}

  private noId = new Set<Op>();
  /** Made-up ids that a request may have turned into real ones. */
  private madeUp = new Set<string>();
  /** Did the last answer have the wrong shape? */
  private odd = false;
  /** Operation and status for which a correct answer was seen. */
  private wellFormed = new Set<string>();
  private checkedLogin = new Set<Op>();
  private again = new Set<Op>();
  private refresh: (() => Promise<Req | undefined>) | undefined;

  async run(on?: (op: string) => void): Promise<Result> {
    const ops = [...(this.spec.focus ?? this.spec.ops)].sort((a, b) => Number(ownAccount(a)) - Number(ownAccount(b)) || ORDER.indexOf(a.method) - ORDER.indexOf(b.method) || a.path.split('/').length - b.path.split('/').length);
    let deleting = false;
    for (const op of ops) {
      if (this.down) { this.skip(op, 'The API stopped answering before this one.'); continue; }
      if (op.method === 'DELETE' && !deleting) { deleting = true; await this.secondLook(on); }
      on?.(nameOf(op));
      if (ownAccount(op) && !this.o.throwaway) { this.skip(op, 'It changes the account behind your login, which could lock this run out. Add --throwaway if that is fine.'); if (op.secured) await this.loginOnly(op); continue; }
      await this.operation(op);
      if (ownAccount(op) && await this.lockedOut()) { for (const rest of ops.slice(ops.indexOf(op) + 1)) this.skip(rest, `Your login stopped working after ${nameOf(op)}.`); break; }
    }
    if (!deleting) await this.secondLook(on);
    const findings = this.group();
    return { requests: this.requests, tested: [...this.tested], findings, untested: this.untested };
  }

  /** By now this run has created things, so an id that was missing before may exist. */
  private async secondLook(on?: (op: string) => void): Promise<void> {
    for (const op of [...this.noId]) {
      if (this.down) return;
      const ids = await this.ids(op, false);
      if (!ids || ids.weakest === 'guess' || ids.weakest === 'example') continue;
      this.untested = this.untested.filter((u) => u.op !== nameOf(op));
      on?.(nameOf(op));
      await this.operation(op);
    }
  }

  private skip(op: Op, reason: string): void { const why = this.tested.has(nameOf(op)) && !/^\d/.test(reason) ? `Only the login was tested. ${reason}` : reason; if (!this.untested.some((u) => u.op === nameOf(op) && u.why === why)) this.untested.push({ op: nameOf(op), why }); }
  private isFile = (op: Op, name: string): boolean => { const s = this.spec.flat(this.spec.flat(op.body?.schema ?? {}).properties?.[name] ?? {}); const f = s.type === 'array' ? this.spec.flat(s.items ?? {}) : s; return f.format === 'binary' || f.contentMediaType !== undefined; };

  /** A request that worked with the login before. Does it still? */
  private async lockedOut(): Promise<boolean> {
    const [, req] = [...this.accepted].find(([op]) => op.method === 'GET' && op.secured && !op.path.includes('{')) ?? [];
    if (!req) return false;
    this.requests++;
    return [401, 403].includes((await send(this.o, req, this.isFile)).status);
  }
  private async loginOnly(op: Op): Promise<void> { if (!op.path.includes('{')) await this.login(op, {}); }

  // --- one request, with the checks that every answer gets
  private async call(r: Req, what: string, broken = false): Promise<Res> {
    this.requests++;
    let res = await send(this.o, r, this.isFile);
    // A server may close an idle connection just as it is used again. That is not a fault.
    if (res.status === 0 && !/no answer within/.test(res.error ?? '')) { await pause(150); res = await send(this.o, r, this.isFile); }
    this.statuses.add(res.status);
    const base = { curl: curl(this.o, r), also: [] as string[] };
    const op = nameOf(r.op);
    if (res.status === 0) {
      let alive = false;
      for (const wait of [0, 300, 1500]) { if (alive) break; await pause(wait); alive = await fetch(this.o.baseUrl, { redirect: 'manual', signal: AbortSignal.timeout(5000) }).then(() => true, (e: Error) => e.name === 'TimeoutError'); }
      if (!alive) { this.down = true; this.raw.push({ ...base, key: `${op}|down`, level: 'high', kind: 'bug', title: `The API stopped answering after ${op} with ${what}`, expected: 'An answer', actual: res.error ?? '' }); }
      else this.raw.push({ ...base, key: `${op}|silent`, level: 'medium', kind: 'question', title: `${op} gave no answer with ${what}`, expected: 'An answer', actual: res.error ?? '' });
      return res;
    }
    if (res.status >= 500) {
      this.raw.push({ ...base, key: `${op}|crash|${res.text.replace(/\d+|"[^"]*"/g, '').slice(0, 80)}`, level: 'high', kind: 'bug', title: `${op} crashes (${res.status}) with ${what}`, expected: 'An answer below 500, whatever is sent', actual: `${res.status} ${short(res.text)}` });
      return res;
    }
    // When a broken request is accepted, a strange answer is a result of that, not a second bug.
    if (!(broken && res.status < 300)) this.format(r, res, what, base);
    return res;
  }

  /** Does the answer look the way the spec says? */
  private format(r: Req, res: Res, what: string, base: { curl: string; also: string[] }): void {
    const op = nameOf(r.op), code = String(res.status), known = r.op.responses;
    const content = known[code] ?? known[`${code[0]}XX`] ?? known.DEFAULT;
    const first: Raw = { ...base, key: `status|${code}`, level: 'low', kind: 'spec', title: `${op} answers ${code}, which is not in the spec`, expected: `One of: ${Object.keys(known).join(', ') || 'none listed'}`, actual: `${code} ${short(res.text)}` };
    if (!content) { const m = this.missingStatus.get(code) ?? { ops: new Set<string>(), first }; m.ops.add(op); this.missingStatus.set(code, m); return; }
    const kinds = Object.keys(content);
    if (!kinds.length || res.status === 204 || res.status === 304 || (res.status >= 300 && res.status < 400)) return;
    const add = (level: Level, kind: Kind, problem: string): void => { this.raw.push({ ...base, key: `${code[0] === '2' ? op : ''}|format|${code}|${problem.replace(/\b\d+\b/g, 'N')}`, level, kind, title: `${op} answers ${code} in a different format than the spec: ${short(problem, 120)}`, expected: `What the spec describes for ${code}`, actual: `${code} ${short(res.text)}\nSeen with ${what}` }); };
    const fits = kinds.find((k) => k === res.type || k === '*/*' || (k.endsWith('/*') && res.type.startsWith(k.slice(0, -1))) || (/json/.test(k) && /json/.test(res.type)));
    if (!fits) { add('medium', 'bug', res.text === '' ? `the spec promises ${kinds[0]}, but the answer is empty` : `the spec promises ${kinds.join(' or ')}, but the answer is ${res.type || 'unlabelled'}`); return; }
    const schema = content[fits];
    if (!schema || !/json/.test(res.type)) return;
    if (res.json === undefined) { add('medium', 'bug', res.text === '' ? 'the answer is empty' : 'the answer is not valid JSON'); return; }
    let hard: string[], soft: string[];
    try { hard = this.spec.errors(schema, res.json, 'response', false); soft = hard.length ? [] : this.spec.errors(schema, res.json, 'response', true); } catch { return; }
    // null where the spec names a type: usually the spec forgot to say that the field can be empty.
    const empty = hard.filter((e) => /must be \w+$/.test(e) && at(res.json, e.split(' ')[0]!) === null), rest = hard.filter((e) => !empty.includes(e));
    for (const e of empty) { const field = e.split(' ')[0]!.replace(/(^|\.)\d+(?=\.|$)/g, '$1[]').split('.').slice(-2).join('.'); this.raw.push({ ...base, key: `null|${field.split('.').at(-1)}`, level: 'low', kind: 'spec', title: `${op} answers null for ${field}, but the spec says it is always ${e.match(/must be (\w+)$/)![1]}`, expected: 'A value, or a spec that says the field can be null', actual: `${code} ${short(res.text)}` }); }
    // Made-up values for optional things can shape the answer. If the normal request got a good one, only ask.
    const optional = r.op.params.filter((p) => !p.required && p.in !== 'path' && p.name in { ...r.query, ...r.headers, ...r.cookies }).map((p) => p.name).join(', ');
    if (rest.length) this.odd = true;
    if (rest.length && optional && this.wellFormed.has(`${op} ${code}`)) this.raw.push({ ...base, key: `shape|${optional}`, level: 'medium', kind: 'question', title: `${op} answers ${code} in a different format when ${optional} is sent: ${short(rest.slice(0, 2).join('; '), 120)}`, expected: `What the spec describes for ${code}, or a spec that says what ${optional} does to it`, actual: `${code} ${short(res.text)}` });
    else if (rest.length) add('medium', 'bug', rest.slice(0, 3).join('; ')); else this.wellFormed.add(`${op} ${code}`);
    if (hard.length) return;
    if (soft.length) add('low', 'spec', soft.slice(0, 2).join('; '));
  }

  // --- finding ids
  private keyFor(p: Param, collection: string, thing: Json): Json {
    let t = Array.isArray(thing) ? thing.at(-1) : thing;
    // { data: {...} } or { user: {...} }
    if (isObj(t) && t.id === undefined) { const inner = Object.values<Json>(t).filter(isObj); if (inner.length === 1 && Object.keys(t).length <= 3 && t[p.name] === undefined) t = inner[0]; }
    if (!isObj(t)) return ['string', 'number'].includes(typeof t) ? t : undefined;
    const last = collection.split('/').filter((x) => x && !x.startsWith('{')).at(-1) ?? '', one = last.replace(/ies$/, 'y').replace(/s$/, '');
    const plain = (x: string): string => x.replace(/[_-]/g, '').toLowerCase();
    const want = [p.name, 'id', `${one}Id`, '_id', 'uuid', p.name.replace(/([a-z])([A-Z])/g, '$1_$2').split(/[_-]/).at(-1)!, 'slug', 'key', 'code', 'name'].map(plain);
    for (const w of want) for (const [k, v] of Object.entries(t)) if (plain(k) === w && ['string', 'number'].includes(typeof v) && this.fits(p, v)) return v;
    return undefined;
  }
  private fits(p: Param, v: Json): boolean {
    try { return !this.spec.errors(p.schema, v, 'request').length || (typeof v === 'number' && !this.spec.errors(p.schema, String(v), 'request').length) || (typeof v === 'string' && /^\d+$/.test(v) && !this.spec.errors(p.schema, Number(v), 'request').length); } catch { return true; }
  }

  private async findId(op: Op, p: Param, sofar: Record<string, Json>, mustOwn: boolean, fresh: boolean): Promise<Id> {
    if (this.o.given[p.name] !== undefined) return { value: this.o.given[p.name], from: 'given' };
    const shape = (x: string): string => x.replace(/\{[^}]+\}/g, '{}').replace(/\/$/, '');
    const collection = op.path.slice(0, op.path.indexOf(`{${p.name}}`)).replace(/\/$/, '');
    const at = (m: string): Op | undefined => this.spec.ops.find((x) => x.method === m && shape(x.path) === shape(collection));
    // The parent's ids are already known, so the new thing is made under the same parent.
    const parents = (x: Op): Record<string, Json> => Object.fromEntries(Object.keys(sofar).slice(0, (x.path.match(/\{/g) ?? []).length).map((k, i) => [x.path.match(/\{([^}]+)\}/g)?.[i]?.slice(1, -1) ?? k, sofar[k]]));
    const maker = at('POST'), list = at('GET');
    if (maker && this.o.allowChanges && !this.making.has(maker) && (mustOwn || fresh || !list)) {
      const done = await this.ready(maker, parents(maker), true);
      const v = done && (this.keyFor(p, collection, done.res.json) ?? done.res.location?.split('?')[0]!.split('/').filter(Boolean).at(-1));
      if (v !== undefined && v !== '') return { value: v, from: 'created' };
    }
    if (list && list !== op) {
      const r = await this.build(list, {}, parents(list));
      if (r) {
        const res = await this.call(r, 'a normal request');
        const items = Array.isArray(res.json) ? res.json : isObj(res.json) ? Object.values<Json>(res.json).find((x) => Array.isArray(x) && x.length) : undefined;
        const v = items?.length ? this.keyFor(p, collection, items[0]) : undefined;
        if (v !== undefined) return { value: v, from: 'listed' };
      }
    }
    if (maker && this.o.allowChanges && !this.making.has(maker) && !mustOwn && !fresh) return this.findId(op, p, sofar, true, false);
    const s = this.spec.flat(p.schema), example = [p.example, s.example, ...(Array.isArray(s.examples) ? s.examples : []), s.default].find((x) => x !== undefined && x !== null);
    return example !== undefined ? { value: example, from: 'example' } : { value: make(this.spec, p.schema, { n: 1, name: p.name }), from: 'guess' };
  }

  /** Values for fields such as customerId come from the list of customers. */
  private known = new Map<string, Json>();
  private async learn(names: string[]): Promise<void> {
    for (const name of names) {
      const m = name.match(/^(.+?)_?ids?$/i);
      if (!m || this.known.has(name)) continue;
      const one = m[1]!.replace(/[_-]/g, '').toLowerCase();
      const list = this.spec.ops.find((x) => x.method === 'GET' && !x.path.includes('{') && [one, `${one}s`, `${one}es`, one.replace(/y$/, 'ies')].includes(x.path.split('/').at(-1)!.replace(/[_-]/g, '').toLowerCase()));
      this.known.set(name, undefined);
      if (!list) continue;
      const r = await this.build(list, {}, {}); if (!r) continue;
      const res = await this.call(r, 'a normal request');
      const items = Array.isArray(res.json) ? res.json : isObj(res.json) ? Object.values<Json>(res.json).find((x) => Array.isArray(x) && x.length) : undefined;
      if (items?.length) this.known.set(name, this.keyFor({ name: 'id', in: 'path', required: true, schema: {}, explode: false }, list.path, items[0]));
    }
  }

  // --- building a request that the spec allows
  private async build(op: Op, how: { all?: boolean; fresh?: boolean; example?: boolean }, path: Record<string, Json>): Promise<Req | undefined> {
    const n = ++this.n, r: Req = { op, path, query: {}, headers: {}, cookies: {}, login: 'yours' };
    const hint = (k: string): Json => this.known.get(k);
    for (const p of op.params) {
      if (p.in === 'path') continue;
      if (!p.required && !how.all) continue;
      if (p.in === 'header' && /^(accept|content-type|authorization|host|user-agent|content-length|connection)$/i.test(p.name)) continue;
      const v = this.o.given[p.name] ?? (p.example !== undefined && !how.fresh ? p.example : make(this.spec, p.schema, { n, name: p.name, fresh: how.fresh, all: how.all, hint }));
      if (v === null) continue;
      if (p.in === 'query') r.query[p.name] = v; else if (p.in === 'header') r.headers[p.name] = v; else r.cookies[p.name] = v;
    }
    if (op.body) {
      const { schema, example } = op.body;
      const fits = (v: Json): boolean => { try { return !this.spec.errors(schema, v, 'request').length; } catch { return false; } };
      let base: Json;
      for (const branch of [0, 1, 2, 3]) { this.spec.branch = branch; base = make(this.spec, schema, { n, all: how.all, fresh: how.fresh, hint }); if (fits(base)) break; }
      this.spec.branch = 0;
      if (how.example && example !== undefined && fits(example)) r.body = how.all && isObj(base) && isObj(example) ? { ...base, ...example } : structuredClone(example);
      else r.body = base;
      if (op.body.kind === 'json' && !fits(r.body)) return undefined;
    }
    return r;
  }

  /** Finds a normal request that the API accepts. Everything else is a small change to that request. */
  private async ready(op: Op, path: Record<string, Json> | undefined, making = false, what = 'a normal request'): Promise<{ req: Req; res: Res } | undefined> {
    if (making) this.making.add(op);
    try {
      const names = Object.keys(op.body ? this.spec.flat(op.body.schema).properties ?? {} : {});
      if (this.o.allowChanges || op.method === 'GET') await this.learn(names);
      const ways = making && this.accepted.has(op) ? [{ fresh: true }, { example: true }, {}] : [{ example: true }, {}, { fresh: true }, { all: true, example: true }];
      let last: { req: Req; res: Res } | undefined; const seen = new Set<string>();
      for (const how of ways) {
        const ids = path && Object.keys(path).length >= (op.path.match(/\{/g) ?? []).length ? path : (await this.ids(op, false))?.values;
        if (!ids) return undefined;
        const req = await this.build(op, how, ids);
        if (!req) continue;
        const same = JSON.stringify([req.query, req.headers, req.cookies, req.body, req.path]);
        if (seen.has(same)) continue; seen.add(same);
        const res = await this.call(req, what);
        last = { req, res };
        if (good(res)) { this.accepted.set(op, req); return last; }
        if ([401, 403, 404, 405, 429].includes(res.status) || res.status === 0) break;
      }
      if (last && making) return undefined;
      return last;
    } finally { this.making.delete(op); }
  }

  /** Values for the {parts} of the path. Undefined when this run may not touch what it found. */
  private async ids(op: Op, fresh: boolean, own = op.method !== 'GET'): Promise<{ values: Record<string, Json>; weakest: Id['from'] } | undefined> {
    const values: Record<string, Json> = {}; let weakest: Id['from'] = 'given';
    const order: Id['from'][] = ['given', 'created', 'listed', 'example', 'guess'];
    for (const [, name] of op.path.matchAll(/\{([^}]+)\}/g)) {
      const p = op.params.find((x) => x.in === 'path' && x.name === name)!, s = this.spec.flat(p.schema);
      if (this.o.given[p.name] === undefined && (Array.isArray(s.enum) || s.const !== undefined || s.type === 'boolean')) { values[p.name] = make(this.spec, p.schema, { n: 1 }); continue; }
      const id = await this.findId(op, p, values, own, fresh);
      if (op.method !== 'GET' && !this.o.throwaway && !['given', 'created'].includes(id.from)) return undefined;
      values[p.name] = id.value;
      if (order.indexOf(id.from) > order.indexOf(weakest)) weakest = id.from;
    }
    return { values, weakest };
  }

  // --- everything for one operation
  /** One more try with another kind of id, and never more than one. */
  private async otherWay(op: Op, own: boolean): Promise<void> { this.again.add(op); await this.operation(op, own); }
  private async operation(op: Op, own = op.method !== 'GET'): Promise<void> {
    if (op.method !== 'GET' && !this.o.allowChanges) return this.skip(op, 'It can change data, and this is not a local address. Add --allow-changes if that is fine.');
    if (op.otherBody) return this.skip(op, `It takes ${op.otherBody}, which this tool cannot build.`);
    const inPath = op.path.includes('{');
    const found = await this.ids(op, false, own);
    if (!found) return this.skip(op, `It changes something that already exists, and I could not create one to use. Give an id that may be changed (--param ${op.path.match(/\{([^}]+)\}/)?.[1]}=...), or add --throwaway if none of the data matters.`);

    if (op.secured && !this.checkedLogin.has(op)) { this.checkedLogin.add(op); await this.login(op, found.values); }
    if (this.down) return;
    const guessed = found.weakest === 'guess' || found.weakest === 'example';
    this.odd = false;
    const base = await this.ready(op, found.values, false, inPath && guessed ? Object.entries(found.values).map(([k, v]) => `${k} ${show(v)}`).join(' and ') : undefined);
    if (!base) return this.skip(op, 'I could not build a request that fits its spec.');
    const { req, res } = base, said = short(res.text, 160);
    if (!good(res)) {
      // It fails for what this run created. Where any data may be changed, something older is worth a try.
      const older = !this.again.has(op) && inPath && own && op.method !== 'GET' && this.o.throwaway && found.weakest === 'created' && (res.status === 404 || res.status >= 500);
      if (res.status === 0 || res.status >= 500) { this.tested.add(nameOf(op)); return older ? this.otherWay(op, false) : undefined; }
      if (res.status === 401 || res.status === 403) return this.skip(op, this.o.auth || Object.keys(this.o.headers).length ? `It answered ${res.status} with your login.` : `It needs a login (${res.status}). Add --auth.`);
      if (res.status === 404 && inPath && found.weakest === 'created') {
        this.raw.push({ key: `${nameOf(op)}|lost`, level: 'medium', kind: 'question', title: `${nameOf(op)} cannot find something that was just created`, expected: 'The new item, because creating it was answered with success', actual: `404 ${short(res.text)}`, curl: curl(this.o, req), also: [] });
        return older ? this.otherWay(op, false) : this.skip(op, 'It answered 404 for an item that this run had just created.');
      }
      // The id came from a list, but the thing itself is gone. Something this run creates will be there.
      if (res.status === 404 && inPath && !own && !this.again.has(op) && found.weakest !== 'given' && this.o.allowChanges) { const mine = await this.ids(op, true, true); if (mine?.weakest === 'created') return this.otherWay(op, true); }
      if (res.status === 404 && inPath && found.weakest !== 'given' && found.weakest !== 'created') { this.noId.add(op); return this.skip(op, `I could not find an id that exists. Give one with --param ${[...op.path.matchAll(/\{([^}]+)\}/g)].map((m) => `${m[1]}=...`).join(' --param ')}.`); }
      if (res.status === 429) return this.skip(op, 'The API is limiting how often I may call it (429).');
      if ([400, 409, 415, 422].includes(res.status)) this.raw.push({ key: `normal|${res.status} ${short(res.text)}`, level: 'medium', kind: 'question', title: `${nameOf(op)} refuses a request that fits its spec`, expected: 'The spec allows this request. Either it leaves out a rule, or the API is wrong', actual: `${res.status} ${short(res.text)}`, curl: curl(this.o, req), also: [] });
      return this.skip(op, `It refused every normal request I tried, so bad ones prove nothing. It said: ${res.status} ${said}`);
    }
    this.tested.add(nameOf(op));
    if (op.method === 'DELETE') { await this.unknownId(op, req); return; }

    // The fullest request that is accepted gives the most fields to try.
    let full = req;
    const all = await this.build(op, { all: true, example: true }, req.path);
    if (all && JSON.stringify([all.query, all.headers, all.cookies, all.body]) !== JSON.stringify([req.query, req.headers, req.cookies, req.body])) {
      const wasOdd = this.odd; this.odd = false;
      const r = await this.call(all, 'every optional field filled in');
      // Something like a "fields" filter changed the answer. Keep the optional body fields, and leave the rest out.
      if (good(r) && this.odd && !wasOdd) full = { ...all, query: req.query, headers: req.headers, cookies: req.cookies };
      else if (good(r)) full = all;
      else if ([400, 422].includes(r.status)) this.raw.push({ key: `${nameOf(op)}|normal`, level: 'medium', kind: 'question', title: `${nameOf(op)} refuses a request with every optional field filled in`, expected: 'The spec allows this request. Either it leaves out a rule, or the API is wrong', actual: `${r.status} ${short(r.text)}`, curl: curl(this.o, all), also: [] });
    }
    // Some APIs refuse the same name or email twice. Then every try needs new ones.
    this.refresh = undefined;
    if (op.method === 'POST' && op.body && full.body !== undefined) {
      const again = await this.call(full, 'the same request again');
      if (!good(again) && [400, 409, 422].includes(again.status)) {
        const wide = full.body !== req.body, keep = full;
        const renew = async (): Promise<Req | undefined> => { const b = await this.build(op, { fresh: true, all: wide }, keep.path); return b && { ...b, query: keep.query, headers: keep.headers, cookies: keep.cookies }; };
        const first = await renew(), res = first && await this.call(first, 'a normal request');
        if (first && res && good(res)) { full = first; this.refresh = renew; }
      }
    }
    await this.changes(op, full);
    this.refresh = undefined;
    await this.unknownId(op, full);
  }

  private async login(op: Op, path: Record<string, Json>): Promise<void> {
    for (const login of ['none', 'made-up'] as const) {
      if (login === 'made-up' && !op.logins.some((l) => l.place === 'header')) continue;
      const ids = op.method === 'DELETE' ? (await this.ids(op, true))?.values ?? path : path;
      const r = await this.build(op, { example: true }, ids);
      if (!r) return;
      const res = await this.call({ ...r, login }, login === 'none' ? 'no login' : 'a made-up login');
      if (this.down) return;
      if (res.status >= 200 && res.status < 300) {
        this.raw.push({ key: `${nameOf(op)}|login`, level: 'critical', kind: 'bug', title: `${nameOf(op)} works ${login === 'none' ? 'without a login' : 'with a made-up login'}`, expected: '401 or 403', actual: `${res.status} ${short(res.text)}`, curl: curl(this.o, { ...r, login }), also: [] });
        return;
      }
      if (res.status === 401 || res.status === 403) this.tested.add(nameOf(op));
    }
  }

  private async unknownId(op: Op, req: Req): Promise<void> {
    const name = [...op.path.matchAll(/\{([^}]+)\}/g)].at(-1)?.[1];
    if (!name) return;
    const p = op.params.find((x) => x.in === 'path' && x.name === name)!, s = this.spec.flat(p.schema), listed = '404' in op.responses;
    if (Array.isArray(s.enum) || s.type === 'boolean' || (!listed && op.method !== 'GET')) return;
    // Its own value for each method, because a PUT may create what was missing.
    const n = ORDER.indexOf(op.method);
    const v = ['integer', 'number'].includes(s.type) ? 987_654_321 + n : s.format === 'uuid' ? `00000000-0000-4000-8000-00000000000${n}` : s.pattern || s.minLength || s.maxLength ? sized(s, Math.min(s.maxLength ?? 24, Math.max(s.minLength ?? 1, 12))) : `no-such-id-${n}f2c`;
    if (v === undefined || !this.fits(p, v) || this.madeUp.has(`${op.path} ${v}`)) return;
    const r = { ...req, path: { ...req.path, [name]: v } }, res = await this.call(r, `an unknown ${name}`);
    if (res.status >= 200 && res.status < 300 && op.method !== 'GET') this.madeUp.add(`${op.path} ${v}`);
    if (listed && res.status >= 200 && res.status < 300) this.raw.push({ key: `${nameOf(op)}|unknown`, level: 'medium', kind: 'bug', title: `${nameOf(op)} answers ${res.status} for ${name} ${show(v)}, which does not exist`, expected: '404, as the spec says', actual: `${res.status} ${short(res.text)}`, curl: curl(this.o, r), also: [] });
  }

  // --- one change at a time
  private async changes(op: Op, base: Req): Promise<void> {
    let left = this.o.maxPerOp;
    const body = op.body;
    const isBad = (v: Json, formats = true): boolean => { try { return this.spec.errors(body!.schema, v, 'request', formats).length > 0; } catch { return false; } };
    const attempt = async (r: Req, t: { field: string; what: string; kind: Try['kind'] | 'missing'; good: boolean; control?: () => Req | undefined }): Promise<void> => {
      if (left-- <= 0 || this.down) return;
      const phrase = t.kind === 'missing' ? `no ${t.field.replace(/^the /, '')}` : `${t.field} set to ${t.what}`;
      // The field being tested keeps its value. The others get new ones.
      if (this.refresh && isObj(r.body) && isObj(base.body)) {
        const next = await this.refresh(), top = t.field.split(/[.[]/)[0]!;
        if (next && isObj(next.body)) r = { ...r, body: Object.fromEntries(Object.entries<Json>(r.body).map(([k, v]) => [k, k !== top && k in next.body && JSON.stringify(v) === JSON.stringify(base.body[k]) ? next.body[k] : v])) };
      }
      const res = await this.call(r, phrase, !t.good), where = `${nameOf(op)}|${t.field}`, found = { curl: curl(this.o, r), also: [] as string[], field: t.field };
      if (res.status === 0 || res.status >= 500) return;
      if (!t.good) {
        if (res.status >= 200 && res.status < 300) this.raw.push({ ...found, key: `${where}|accepted`, accepted: true, level: ['format', 'extra', 'null'].includes(t.kind) ? 'low' : 'medium', kind: 'bug', title: `${nameOf(op)} accepts ${phrase}`, expected: 'A 4xx answer, because the spec does not allow this', actual: `${res.status} ${short(res.text)}` });
        else if (res.status >= 400) this.refused.set(nameOf(op), (this.refused.get(nameOf(op)) ?? 0) + 1);
        return;
      }
      if (![400, 413, 415, 422].includes(res.status)) return;
      // Is it the limit, or would any made-up value be refused here?
      const c = t.control?.(), again = c && this.refresh ? await this.refresh() : undefined;
      const other = c && await this.call(again && isObj(c.body) && isObj(again.body) ? { ...c, body: { ...again.body, [t.field]: c.body[t.field] ?? again.body[t.field] } } : c, `an ordinary value for ${t.field}`);
      const sure = !c || (other && good(other));
      this.raw.push({ ...found, key: `${where}|refused`, level: 'medium', kind: sure ? 'bug' : 'question', title: `${nameOf(op)} refuses ${phrase}`, expected: sure ? 'The spec allows this value' : 'The spec allows this value, but other made-up values are refused too. There may be a rule the spec leaves out', actual: `${res.status} ${short(res.text)}` });
    };

    for (const p of op.params) {
      if (p.in === 'header' && /^(accept|content-type|authorization|host|user-agent|content-length|connection)$/i.test(p.name)) continue;
      const slot = p.in === 'path' ? 'path' : p.in === 'query' ? 'query' : p.in === 'header' ? 'headers' : 'cookies';
      const place = { path: 'in the path', query: 'in the query', headers: 'header', cookies: 'cookie' }[slot], field = `${p.name} (${place})`;
      const put = (v: Json): Req => ({ ...base, [slot]: { ...base[slot], [p.name]: v } });
      if (p.required && p.in !== 'path' && this.o.given[p.name] === undefined) { const { [p.name]: _gone, ...rest } = base[slot]; await attempt({ ...base, [slot]: rest }, { field, what: '', kind: 'missing', good: false }); }
      const t = tries(this.spec, p.schema, base[slot][p.name], true);
      const bad = (v: Json): boolean => { try { return this.spec.errors(p.schema, v, 'request').length > 0; } catch { return false; } };
      for (const x of t.bad) if (bad(x.value) && (typeof x.value !== 'string' || !['integer', 'number', 'boolean'].includes(this.spec.flat(p.schema).type) || x.kind === 'type') && !(p.in !== 'query' && x.value === '')) await attempt(put(x.value), { ...x, field, good: false });
      if (p.in !== 'path') for (const x of t.good) if (!bad(x.value)) await attempt(put(x.value), { ...x, field, good: true });
    }
    if (!body || base.body === undefined) return;

    if (body.kind === 'json' && body.required) {
      await attempt({ ...base, body: undefined, raw: '{"broken": ' }, { field: 'the body', what: 'broken JSON', kind: 'type', good: false });
      if (isBad(null)) await attempt({ ...base, body: undefined }, { field: 'the body', what: '', kind: 'missing', good: false });
    }
    const asText = body.kind !== 'json';
    const walk = async (schema: Schema, value: Json, path: (string | number)[]): Promise<void> => {
      if (path.length > 4) return;
      const s = this.spec.flat(schema);
      const put = (at: (string | number)[], v: Json, drop = false): Json => {
        if (!at.length) return v;
        const copy = structuredClone(base.body); let o = copy;
        for (const k of at.slice(0, -1)) o = o[k];
        if (drop) delete o[at.at(-1)!]; else o[at.at(-1)!] = v;
        return copy;
      };
      const label = (at: (string | number)[]): string => (at.length ? at.join('.').replace(/\.0(?=\.|$)/g, '[0]') : 'the body');
      const { good: ok, bad } = tries(this.spec, schema, value, asText);
      const text = this.spec.flat(schema);
      for (const x of bad) {
        const v = put(path, x.value);
        // Checked against the whole body. A value the spec allows after all is never called wrong.
        if (asText ? this.bad(schema, x.value) : isBad(v)) await attempt({ ...base, body: v }, { ...x, field: label(path), good: false });
      }
      for (const x of ok) {
        const v = put(path, x.value);
        if (asText ? this.bad(schema, x.value) : isBad(v)) continue;
        await attempt({ ...base, body: v }, { ...x, field: label(path), good: true, ...(text.type === 'string' && { control: () => {
          const lo = text.minLength ?? 1, hi = text.maxLength ?? lo + 10, mid = sized(text, Math.max(lo, Math.min(hi, Math.floor((lo + Math.min(hi, lo + 20)) / 2))));
          return mid === undefined || mid === x.value ? undefined : { ...base, body: put(path, mid) };
        } }) });
      }
      if (s.type === 'object' && isObj(value)) for (const [k, sub] of Object.entries<Schema>(s.properties ?? {})) {
        if (this.spec.flat(sub).readOnly === true) continue;
        if ((s.required ?? []).includes(k) && k in value) { const v = put([...path, k], undefined, true); if (asText || isBad(v)) await attempt({ ...base, body: v }, { field: label([...path, k]), what: '', kind: 'missing', good: false }); }
        await walk(sub, value[k], [...path, k]);
      }
      else if (s.type === 'array' && Array.isArray(value) && value.length && s.items) await walk(s.items, value[0], [...path, 0]);
    };
    await walk(body.schema, base.body, []);
    if (left < 0) this.skip(op, `${-left} more tests were left out. Raise --max-per-operation to run them.`);
  }
  private bad(schema: Schema, v: Json): boolean { try { return this.spec.errors(schema, v, 'request').length > 0; } catch { return false; } }

  // --- one finding per cause
  private group(): Finding[] {
    // Nothing exists at this address. That says something about the address, not about the API.
    if (this.statuses.size === 1 && this.statuses.has(404)) { this.raw = []; this.missingStatus.clear(); this.untested = [{ op: 'Everything', why: `Every request got 404, so ${this.o.baseUrl} is probably not the right address. Check --url, including any prefix such as /api/v1.` }]; }
    const out = new Map<string, Raw>();
    let raw = this.raw;
    // An operation that lets everything through has one problem, not one for each field.
    for (const op of new Set(raw.filter((r) => r.accepted).map((r) => r.title.split(' accepts ')[0]!))) {
      const mine = raw.filter((r) => r.accepted && r.title.startsWith(`${op} accepts `)), fields = new Set(mine.map((r) => r.field));
      if (fields.size >= 4 && (this.refused.get(op) ?? 0) <= 1) raw = [...raw.filter((r) => !mine.includes(r)), { ...mine[0]!, key: `${op}|unchecked`, level: 'medium', title: `${op} does not check its input: it accepted ${mine.length} requests that break the spec`, also: mine.slice(1).map((m) => m.title.split(' accepts ')[1]!) }];
    }
    for (const r of raw) {
      const had = out.get(r.key);
      if (!had) { out.set(r.key, { ...r, also: [...r.also] }); continue; }
      const extra = r.key.startsWith('normal|') ? r.title.split(' refuses ')[0]! : /^(\|format|shape|null)\|/.test(r.key) ? r.title.split(' answers ')[0]! : r.title.replace(/^.* (?:with|accepts|refuses) /, '');
      if (r.title !== had.title && !had.also.includes(extra)) had.also.push(extra);
      if (RANK[r.level] < RANK[had.level]) { had.level = r.level; }
    }
    for (const [code, { ops, first }] of this.missingStatus) out.set(`status|${code}`, { ...first, title: ops.size === 1 ? first.title : `${ops.size} operations answer ${code}, which is not in their spec`, also: ops.size === 1 ? [] : [...ops] });
    const order: Record<Kind, number> = { bug: 0, question: 1, spec: 2 };
    return [...out.values()].map(({ key: _k, field: _f, accepted: _a, ...f }) => f).sort((a, b) => order[a.kind] - order[b.kind] || RANK[a.level] - RANK[b.level]);
  }
}
export { urlOf };
