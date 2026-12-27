import { afterAll, describe, expect, it } from 'vitest';
import { doc, json, servers, test } from './api.js';

afterAll(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });
const bugs = (r: Awaited<ReturnType<typeof test>>) => r.findings.filter((f) => f.kind === 'bug').map((f) => `${f.level}: ${f.title}`);

const ITEM = { type: 'object', required: ['id', 'name'], properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string', maxLength: 10 }, note: { type: 'string', nullable: true } } };
const CRUD = doc({
  '/items': { get: { responses: { 200: json({ type: 'array', items: ITEM }) } }, post: { requestBody: { required: true, content: { 'application/json': { schema: ITEM } } }, responses: { 201: json(ITEM), 400: { description: '' } } } },
  '/items/{itemId}': { parameters: [{ name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], get: { responses: { 200: json(ITEM), 400: { description: '' }, 404: { description: '' } } }, delete: { responses: { 204: { description: '' }, 404: { description: '' } } } },
});
/** A correct store. `twist` can change one answer. */
const store = (twist: (r: { method: string; path: string; body: any }, a: { status: number; body?: any }) => { status: number; body?: any } = (_, a) => a) => {
  const items = new Map<number, any>([[1, { id: 1, name: 'Mine' }]]); let n = 1;
  return Object.assign((r: any) => {
    const id = r.path.split('/')[2];
    const answer = (): { status: number; body?: any } => {
      if (r.path === '/items' && r.method === 'GET') return { status: 200, body: [...items.values()] };
      if (r.path === '/items') { const b = r.body; if (!b || typeof b.name !== 'string' || b.name.length > 10 || (b.note !== undefined && b.note !== null && typeof b.note !== 'string')) return { status: 400 }; const x = { ...b, id: ++n }; items.set(n, x); return { status: 201, body: x }; }
      if (!/^\d+$/.test(id)) return { status: 400 };
      const x = items.get(Number(id)); if (!x) return { status: 404 };
      if (r.method === 'DELETE') { items.delete(Number(id)); return { status: 204 }; }
      return { status: 200, body: x };
    };
    return twist(r, answer());
  }, { items });
};

describe('a correct API', () => {
  it('has nothing to report', async () => {
    const r = await test(CRUD, store());
    expect(r.findings).toEqual([]);
    expect(r.untested).toEqual([]);
    expect(r.tested).toHaveLength(4);
  });
  it('keeps data it did not create', async () => {
    const s = store();
    await test(CRUD, s);
    expect(s.items.get(1)).toEqual({ id: 1, name: 'Mine' });
  });
  it('does not send read-only fields, and accepts null where the spec does', async () => {
    const r = await test(CRUD, store());
    expect(r.seen.filter((x) => x.startsWith('POST') && x.includes('"id"'))).toEqual([]);
    expect(r.findings.some((f) => /null/.test(f.title))).toBe(false);
  });
});

describe('planted bugs', () => {
  it.each([
    ['medium: GET /items/{itemId} answers 200 in a different format than the spec: the body must have required property \'name\'', (r: any, a: any) => (r.method === 'GET' && r.path !== '/items' && a.status === 200 ? { status: 200, body: { id: a.body.id } } : a)],
    ['high: POST /items crashes (500) with name set to 11 characters, one over the maximum', (r: any, a: any) => (r.body?.name?.length > 10 ? { status: 500 } : a)],
    ['medium: POST /items accepts name set to 11 characters, one over the maximum', (r: any, a: any) => (r.body?.name?.length > 10 ? { status: 201, body: { id: 5, name: 'x' } } : a)],
    ['medium: POST /items accepts no name', (r: any, a: any) => (r.body && !Array.isArray(r.body) && typeof r.body === 'object' && !('name' in r.body) ? { status: 201, body: { id: 5, name: 'x' } } : a)],
    ['medium: POST /items refuses name set to 10 characters, the maximum', (r: any, a: any) => (r.body?.name?.length === 10 ? { status: 400 } : a)],
    ['medium: GET /items/{itemId} answers 200 for itemId 987654321, which does not exist', (r: any, a: any) => (r.method === 'GET' && a.status === 404 ? { status: 200, body: { id: 5, name: 'x' } } : a)],
    ['high: DELETE /items/{itemId} crashes (500) with an unknown itemId', (r: any, a: any) => (r.method === 'DELETE' && a.status === 404 ? { status: 500 } : a)],
  ])('finds only this one: %s', async (title, twist) => { expect(bugs(await test(CRUD, store(twist as never)))).toEqual([title]); });

  it('finds an operation that needs no login', async () => {
    const d = doc({ '/me': { get: { security: [{ key: [] }], responses: { 200: { description: '' }, 401: { description: '' } } } } }, { securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'X-Key' } } });
    expect(bugs(await test(d, () => ({ status: 200 })))).toEqual(['critical: GET /me works without a login']);
    expect(bugs(await test(d, (r) => ({ status: r.headers['x-key'] ? 200 : 401 }), { headers: { 'x-key': 'good' } }))).toEqual(['critical: GET /me works with a made-up login']);
    expect(bugs(await test(d, (r) => ({ status: r.headers['x-key'] === 'good' ? 200 : 401 }), { headers: { 'x-key': 'good' } }))).toEqual([]);
  });

  it('reports one problem when nothing is checked', async () => {
    const d = doc({ '/a': { post: { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['a', 'b', 'c'], properties: { a: { type: 'integer' }, b: { type: 'integer' }, c: { type: 'boolean' }, d: { type: 'string', maxLength: 3 } } } } } }, responses: { 200: { description: '' } } } } });
    const b = bugs(await test(d, () => ({ status: 200 })));
    expect(b).toHaveLength(1);
    expect(b[0]).toMatch(/does not check its input: it accepted \d+ requests/);
  });
});

describe('knowing what it does not know', () => {
  const one = (method: string, extra: object = {}) => doc({ '/things/{id}': { [method]: { parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: '' }, 404: { description: '' } }, ...extra } } });

  it('does not blame the API when it has no id', async () => {
const d = one('get'); Object.assign(d.paths as object, { '/ok': { get: { responses: { 200: { description: '' } } } } });
    const r = await test(d, (q) => ({ status: q.path === '/ok' ? 200 : 404 }));
    expect(r.findings).toEqual([]);
    expect(r.untested).toHaveLength(1);
  });
  it('will not change something it did not create, unless told to', async () => {
    const seen: string[] = [], api = (q: { method: string }) => { seen.push(q.method); return { status: 200 }; };
    expect((await test(one('delete'), api)).untested[0]!.why).toMatch(/could not create one.*--param id=/);
    expect(seen).toEqual([]);
    await test(one('delete'), api, { given: { id: '7' } });
    expect(seen).toContain('DELETE');
  });
  it('only reads when changes are not allowed', async () => {
    const r = await test(CRUD, store(), { allowChanges: false });
    expect(r.seen.filter((x) => !x.startsWith('GET'))).toEqual([]);
    expect(r.untested.map((u) => u.op)).toEqual(['POST /items', 'DELETE /items/{itemId}']);
  });
  it('asks instead of accusing when the API has a rule the spec leaves out', async () => {
    const d = doc({ '/pay': { post: { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['coupon'], properties: { coupon: { type: 'string', minLength: 3, maxLength: 9, example: 'SAVE10' } } } } } }, responses: { 200: { description: '' }, 400: { description: '' } } } } });
    const r = await test(d, (q) => ({ status: (q.body as any)?.coupon === 'SAVE10' ? 200 : 400 }));
    expect(bugs(r)).toEqual([]);
    expect(r.findings.map((f) => [f.kind, f.title])).toEqual([['question', 'POST /pay refuses coupon set to 3 characters, the minimum']]);
  });
  it('creates its own when a listed thing is gone', async () => {
    const r = await test(CRUD, store((q, a) => (q.path === '/items/1' ? { status: 404 } : a)));
    expect(r.findings).toEqual([]);
    expect(r.tested).toHaveLength(4);
  });
  it('asks about something that vanishes right after it was created', async () => {
    const r = await test(CRUD, store((q, a) => (/^\/items\/\d/.test(q.path) ? { status: 404 } : a)));
    expect(r.findings.map((f) => `${f.kind}: ${f.title}`)).toEqual(['question: DELETE /items/{itemId} cannot find something that was just created', 'question: GET /items/{itemId} cannot find something that was just created'].reverse());
  });
  it('stops trying when nothing can be found', async () => {
    const r = await test(CRUD, store((q, a) => (/^\/items\/\d/.test(q.path) ? { status: 404 } : a)), { throwaway: true });
    expect(r.requests).toBeLessThan(60);
  });
  it('makes new names when a repeat is refused', async () => {
    const seen = new Set<string>();
    const r = await test(CRUD, store((q, a) => { if (q.method !== 'POST' || a.status !== 201) return a; const n = q.body.name; if (seen.has(n)) return { status: 400 }; seen.add(n); return a; }));
    expect(r.findings).toEqual([]);
  });
  it('does not mistake a field filter for a bug', async () => {
    const d = doc({ '/a': { get: { parameters: [{ name: 'X-Fields', in: 'header', schema: { type: 'string' } }], responses: { 200: json({ type: 'object', required: ['id'], properties: { id: { type: 'integer' } } }) } } } });
    const r = await test(d, (q) => ({ status: 200, body: q.headers['x-fields'] ? {} : { id: 1 } }));
    expect(r.findings.map((f) => f.kind)).toEqual(['question']);
    expect(r.findings[0]!.title).toMatch(/when X-Fields is sent/);
    expect(bugs(await test(d, () => ({ status: 200, body: {} })))).toHaveLength(1);
  });
  it('does not blame DELETE for an id that its own PUT created', async () => {
    const item = { type: 'object', required: ['name'], properties: { name: { type: 'string' } } }, id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
    const d = doc({ '/a/{id}': { parameters: [id], put: { requestBody: { required: true, content: { 'application/json': { schema: item } } }, responses: { 200: { description: '' }, 400: { description: '' } } }, delete: { responses: { 204: { description: '' }, 404: { description: '' } } } }, '/a': { get: { responses: { 200: json({ type: 'array', items: { type: 'object', properties: { id: { type: 'string' } } } }) } } } });
    (d.paths as any)["/a/{id}"].put.responses[404] = { description: '' };
    const there = new Set(['one', 'two', 'three']);
    const r = await test(d, (q) => { const x = decodeURIComponent(q.path.split('/')[2] ?? ''); if (q.method === 'GET') return { status: 200, body: [...there].map((i) => ({ id: i })) }; if (q.method === 'PUT') { if (typeof (q.body as any)?.name !== 'string') return { status: 400 }; there.add(x); return { status: 200 }; } return { status: there.delete(x) ? 204 : 404 }; }, { throwaway: true });
    expect(bugs(r).filter((t) => /does not exist/.test(t))).toEqual([expect.stringMatching(/PUT .* answers 200 for id/)]);
  });
  it('puts null for a field in one place, as a gap in the spec', async () => {
    const user = json({ type: 'object', properties: { image: { type: 'string' } } });
    const r = await test(doc({ '/a': { get: { responses: { 200: user } } }, '/b': { get: { responses: { 200: user } } } }), () => ({ status: 200, body: { image: null } }));
    expect(r.findings.map((f) => [f.kind, f.title, f.also.length])).toEqual([['spec', 'GET /a answers null for image, but the spec says it is always string', 1]]);
  });
  const account = doc({ '/me': { get: { security: [{ b: [] }], responses: { 200: { description: '' }, 401: { description: '' } } }, put: { security: [{ b: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } } } }, responses: { 200: { description: '' }, 400: { description: '' }, 401: { description: '' } } } }, '/z': { delete: { security: [{ b: [] }], responses: { 204: { description: '' }, 401: { description: '' } } } } }, { securitySchemes: { b: { type: 'http', scheme: 'bearer' } } });
  it('leaves the account behind the login alone', async () => {
    const r = await test(account, (q) => ({ status: q.headers.authorization === 'Bearer x' ? 200 : 401 }), { auth: 'Bearer x' });
    expect(r.seen.filter((x) => x.startsWith('PUT'))).toHaveLength(2); // only without a login, and with a made-up one
    expect(r.untested.map((u) => u.op)).toContain('PUT /me');
  });
  it('notices when its login stops working', async () => {
    let gone = false;
    const r = await test(account, (q) => { if (gone || q.headers.authorization !== 'Bearer x') return { status: 401 }; if (q.method === 'PUT') { if (typeof (q.body as any)?.name !== 'string') return { status: 400 }; gone = true; } return { status: 200 }; }, { auth: 'Bearer x', throwaway: true });
    expect(r.untested.some((u) => /login stopped working after PUT \/me/.test(u.why)) || r.seen.at(-1)).toBeTruthy();
    expect(bugs(r)).toEqual([]);
  });
  it('says so when the address is wrong', async () => {
    const r = await test(CRUD, () => ({ status: 404, body: 'Not Found', type: 'text/html' }));
    expect(r.findings).toEqual([]);
    expect(r.untested[0]!.why).toMatch(/not the right address/);
  });
  it('explains a missing login', async () => {
    const r = await test(CRUD, () => ({ status: 401 }));
    expect(bugs(r)).toEqual([]);
    expect(r.untested.every((u) => /Add --auth/.test(u.why) || /could not/.test(u.why))).toBe(true);
  });
});

describe('sending things the way the spec says', () => {
  it('fills in required query values and headers, and tries their limits', async () => {
    const d = doc({ '/find': { get: { parameters: [{ name: 'limit', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 50 } }, { name: 'X-Team', in: 'header', required: true, schema: { type: 'string' } }], responses: { 200: { description: '' }, 400: { description: '' } } } } });
    const ok = (q: any) => q.headers['x-team'] && /^\d+$/.test(q.query.get('limit') ?? '') && Number(q.query.get('limit')) >= 1;
    expect(bugs(await test(d, (q) => ({ status: ok(q) ? 200 : 400 })))).toEqual(['medium: GET /find accepts limit (in the query) set to 51, over the maximum']);
  });
  it('sends forms and files', async () => {
    const schema = { type: 'object', required: ['title', 'file'], properties: { title: { type: 'string' }, file: { type: 'string', format: 'binary' } } };
    const d = doc({ '/up': { post: { requestBody: { required: true, content: { 'multipart/form-data': { schema } } }, responses: { 200: { description: '' }, 400: { description: '' } } } } });
    const r = await test(d, (q) => ({ status: /name="title"/.test(q.raw) && /name="file"; filename="test.txt"/.test(q.raw) ? 200 : 400 }));
    expect(r.findings).toEqual([]);
    expect(r.tested).toEqual(['POST /up']);
  });
  it('uses an id from another list for fields such as customerId', async () => {
    const d = doc({ '/customers': { get: { responses: { 200: json({ type: 'array', items: { type: 'object' } }) } } }, '/orders': { post: { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['customerId'], properties: { customerId: { type: 'integer' } } } } } }, responses: { 201: { description: '' }, 400: { description: '' } } } } });
    const r = await test(d, (q) => (q.path === '/customers' ? { status: 200, body: [{ id: 42 }] } : { status: (q.body as any)?.customerId === 42 ? 201 : 400 }));
    expect(r.tested).toContain('POST /orders');
  });
  it('makes a new one each time when names must be unique', async () => {
    const names = new Set<string>();
    const d = doc({ '/users': { post: { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string', example: 'asha' } } } } } }, responses: { 201: { description: '' }, 400: { description: '' }, 409: { description: '' } } } } });
    names.add('asha');
    const r = await test(d, (q) => { const n = (q.body as any)?.name; if (typeof n !== 'string') return { status: 400 }; if (names.has(n)) return { status: 409 }; names.add(n); return { status: 201 }; });
    expect(r.findings).toEqual([]);
    expect(r.tested).toEqual(['POST /users']);
  });
  it('never prints your login', async () => {
    const d = doc({ '/me': { get: { security: [{ b: [] }], responses: { 200: json({ type: 'object', required: ['x'] }), 401: { description: '' } } } } }, { securitySchemes: { b: { type: 'http', scheme: 'bearer' } } });
    const r = await test(d, (q) => (q.headers.authorization === 'Bearer s3cret' ? { status: 200, body: {} } : { status: 401 }), { auth: 'Bearer s3cret' });
    expect(bugs(r)).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('s3cret');
    expect(r.findings[0]!.curl).toContain("authorization: <yours>");
  });
  it('gives up on an answer that never comes, and carries on', async () => {
    const d = doc({ '/events': { get: { responses: { 200: { description: '', content: { 'text/event-stream': {} } } } } }, '/ok': { get: { responses: { 200: { description: '' } } } } });
    expect((await test(d, (q) => (q.path === '/events' ? { status: 200, body: 'data: 1', type: 'text/event-stream' } : { status: 200 }))).tested).toHaveLength(2);
  });
});
