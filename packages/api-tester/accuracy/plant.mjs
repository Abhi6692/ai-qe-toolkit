/**
 * Plants one bug at a time in a working API, without touching its code: a proxy sits in front and breaks one thing.
 * `plan(spec)` lists every bug that could be planted. `plant(spec, target, bug, login)` starts the proxy.
 */
import { once } from 'node:events';
import http from 'node:http';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function reader(doc) {
  const at = (ref) => ref.slice(2).split('/').reduce((o, k) => o?.[decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~')], doc);
  const open = (x) => (x?.$ref ? at(x.$ref) : x);
  const merge = (a, b) => ({ ...a, ...b, properties: { ...a.properties, ...b.properties }, required: [...(a.required ?? []), ...(b.required ?? [])] });
  /** One plain schema: references followed, allOf merged, "or null" dropped. */
  const plain = (s, depth = 0) => {
    if (!s || depth > 10) return s ?? {};
    if (s.$ref) return plain(at(s.$ref), depth + 1);
    if (s.allOf) return s.allOf.map((x) => plain(x, depth + 1)).reduce(merge, { ...s, allOf: undefined });
    const real = (s.anyOf ?? s.oneOf)?.filter((x) => x.type !== 'null');
    if (real?.length === 1) return { ...s, anyOf: undefined, oneOf: undefined, ...plain(real[0], depth + 1) };
    return Array.isArray(s.type) ? { ...s, type: s.type.find((t) => t !== 'null') } : s;
  };
  const json = (content) => content?.[Object.keys(content).find((type) => /json/.test(type))]?.schema;
  const ops = Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => {
    const o = item[m], security = o.security ?? doc.security ?? [];
    return {
      op: `${m.toUpperCase()} ${path}`, method: m.toUpperCase(), path,
      params: [...(item.parameters ?? []), ...(o.parameters ?? [])].map(open),
      body: json(open(o.requestBody)?.content),
      answers: Object.fromEntries(Object.entries(o.responses ?? {}).map(([code, r]) => [code, json(open(r).content)])),
      secured: security.length > 0 && security.every((x) => Object.keys(x).length),
      re: new RegExp(`^${path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '([^/]+)')}/?$`),
    };
  }));
  return { ops, plain };
}

export function plan(doc) {
  const { ops, plain } = reader(doc), out = [];
  for (const o of ops) {
    const add = (type, more = {}) => out.push({ type, op: o.op, ...more });
    if (o.secured) add('no login check');

    const body = plain(o.body);
    const inputs = [
      ...o.params.filter((p) => p.in === 'query').map((p) => ['query', p.name, plain(p.schema), p.required]),
      ...Object.entries(body.properties ?? {}).map(([name, s]) => ['body', name, plain(s), (body.required ?? []).includes(name)]).filter(([, , s]) => !s.readOnly),
    ];
    for (const [where, field, s, required] of inputs) {
      const text = s.type === 'string' && !s.enum, number = s.type === 'integer' || s.type === 'number', f = { where, field, text };
      const min = text ? s.minLength : number ? s.minimum ?? (s.exclusiveMinimum === true ? undefined : s.exclusiveMinimum) : undefined;
      const max = text ? s.maxLength : number ? s.maximum : undefined;
      if (min > 0 || (number && min !== undefined)) add('minimum not checked', { ...f, min, above: number && s.minimum === undefined });
      if (max !== undefined && max < 1e6) for (const type of ['maximum not checked', 'crash over the maximum', 'maximum off by one']) add(type, { ...f, max });
      if (required) for (const type of ['required field not checked', 'crash when a field is missing']) add(type, f);
      if (number || s.type === 'boolean') add('type not checked', { ...f, want: number ? 'number' : 'boolean' });
      if (s.enum) add('list of values not checked', { ...f, list: s.enum });
    }

    for (const [code, schema] of Object.entries(o.answers)) {
      if (!code.startsWith('2') || !schema) continue;
      const list = plain(schema).type === 'array', s = list ? plain(plain(schema).items) : plain(schema);
      for (const field of (s.required ?? []).filter((k) => s.properties?.[k]).slice(0, 4)) {
        const { type } = plain(s.properties[field]);
        add('field missing in the answer', { field, inList: list });
        if (['integer', 'number', 'string', 'boolean'].includes(type)) add('wrong type in the answer', { field, inList: list, was: type });
      }
    }
    if ('404' in o.answers && o.path.includes('{')) { add('unknown id answers 200'); add('unknown id crashes'); }
  }
  return out;
}

/** Up to `each` bugs of every type, picked at random but the same way every time. */
export function pick(bugs, each) {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const types = Map.groupBy ? Map.groupBy(bugs, (b) => b.type) : bugs.reduce((m, b) => m.set(b.type, [...(m.get(b.type) ?? []), b]), new Map());
  return [...types.values()].flatMap((list) => list.map((b) => [random(), b]).sort((a, b) => a[0] - b[0]).slice(0, each).map(([, b]) => b));
}

export async function plant(doc, target, bug, login) {
  const { ops } = reader(doc), mine = ops.find((o) => o.op === bug.op), to = new URL(target), prefix = to.pathname.replace(/\/$/, '');
  // The last request and answer that worked. A bug that skips a check is played by quietly putting a good value back.
  let goodBody, goodQuery = {}, goodAnswer;

  const forward = (method, path, headers, body) => new Promise((ok, no) => {
    const h = { ...headers, host: to.host };
    delete h['transfer-encoding']; delete h['content-length'];
    if (body.length) h['content-length'] = body.length;
    const r = http.request({ host: to.hostname, port: to.port, method, path, headers: h }, async (res) => {
      try { const parts = []; for await (const c of res) parts.push(c); ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }); } catch (e) { no(e); }
    });
    r.on('error', no);
    r.end(body);
  });
  const which = (method, path) => ops.filter((o) => o.method === method && path.startsWith(prefix) && o.re.test(path.slice(prefix.length))).sort((a, b) => a.path.split('{').length - b.path.split('{').length)[0];

  const server = http.createServer(async (req, res) => {
    const reply = (status, headers, body) => { const h = { ...headers, 'content-length': Buffer.byteLength(body) }; delete h['transfer-encoding']; delete h.connection; res.writeHead(status, h); res.end(body); };
    const answer = (status, error) => reply(status, { 'content-type': 'application/json' }, JSON.stringify({ error }));
    try {
      const parts = [];
      for await (const c of req) parts.push(c);
      let raw = Buffer.concat(parts), body, readable = true;
      try { body = raw.length ? JSON.parse(raw) : undefined; } catch { readable = false; }
      const url = new URL(req.url, 'http://x'), headers = { ...req.headers }, hit = which(req.method, url.pathname) === mine;
      delete headers['accept-encoding']; delete headers.connection;

      if (hit && bug.type === 'no login check' && login) { const [name, value] = login.split(/:\s*(.*)/s); headers[name.toLowerCase()] = value; }

      if (hit && bug.where && readable) {
        const query = bug.where === 'query', object = query || (body && typeof body === 'object');
        const has = query ? url.searchParams.has(bug.field) : Boolean(object) && bug.field in body;
        const sent = query ? url.searchParams.get(bug.field) : body?.[bug.field];
        const value = query && !bug.text && sent && !Number.isNaN(Number(sent)) ? Number(sent) : sent;
        const size = bug.text ? (typeof value === 'string' ? [...value].length : NaN) : typeof value === 'number' ? value : NaN;
        const good = query ? goodQuery[bug.field] : goodBody?.[bug.field];
        const use = (x) => { if (query) url.searchParams.set(bug.field, x); else { body[bug.field] = x; raw = Buffer.from(JSON.stringify(body)); } };
        const wrongType = bug.want === 'number' ? typeof value !== 'number' : !['true', 'false', true, false].includes(value);
        switch (bug.type) {
          case 'minimum not checked': if (size < bug.min || (bug.above && size === bug.min)) use(good ?? (bug.text ? 'a'.repeat(bug.min) : bug.min + (bug.above ? 1 : 0))); break;
          case 'maximum not checked': if (size > bug.max) use(bug.text ? value.slice(0, bug.max) : bug.max); break;
          case 'crash over the maximum': if (size > bug.max) return answer(500, 'planted crash'); break;
          case 'maximum off by one': if (size === bug.max) return answer(400, `${bug.field} is too big`); break;
          case 'crash when a field is missing': if (object && !has) return answer(500, 'planted crash'); break;
          case 'required field not checked': if (object && !has && good !== undefined) use(good); break;
          case 'type not checked': if (has && value !== null && wrongType && good !== undefined) use(good); break;
          case 'list of values not checked': if (has && value !== null && !bug.list.map(String).includes(String(value))) use(bug.list.find((x) => x !== null)); break;
        }
      }

      const real = await forward(req.method, url.pathname + url.search.replace(/\+/g, '%20'), headers, raw);
      let out = real.body;
      if (hit && real.status < 300) {
        goodAnswer = real;
        if (body && typeof body === 'object') goodBody = JSON.parse(raw);
        goodQuery = { ...goodQuery, ...Object.fromEntries(url.searchParams) };
        if (bug.type.endsWith('in the answer')) {
          const j = JSON.parse(out);
          for (const x of bug.inList ? j : [j]) { if (bug.type.startsWith('field')) delete x[bug.field]; else x[bug.field] = bug.was === 'string' ? 12345 : 'oops'; }
          out = Buffer.from(JSON.stringify(j));
        }
      }
      if (hit && real.status === 404 && bug.type === 'unknown id crashes') return answer(500, 'planted crash');
      if (hit && real.status === 404 && bug.type === 'unknown id answers 200') return reply(200, goodAnswer?.headers ?? { 'content-type': 'application/json' }, goodAnswer?.body ?? '{}');
      return reply(real.status, real.headers, out);
    } catch (e) { return reply(502, {}, `proxy: ${e.message}`); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}${prefix}`, stop: () => { server.close(); server.closeAllConnections(); } };
}
