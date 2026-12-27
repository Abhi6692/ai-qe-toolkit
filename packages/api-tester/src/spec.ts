import Ajv2020Module, { type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { parse } from 'yaml';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
export type Schema = Record<string, Json>;
/** Read-only fields are never sent, and write-only fields never come back, so each direction has its own rules. */
export type Side = 'request' | 'response';
export type Place = 'path' | 'query' | 'header' | 'cookie';
export interface Param { name: string; in: Place; required: boolean; schema: Schema; example?: Json; explode: boolean }
export interface Body { required: boolean; mime: string; kind: 'json' | 'form' | 'multipart'; schema: Schema; example?: Json }
export interface Login { header: string; place: 'header' | 'query' | 'cookie' }
export interface Op {
  id: string; method: string; path: string; params: Param[]; body?: Body;
  /** Set when the body is a type this tool cannot build, such as XML. */
  otherBody?: string;
  responses: Record<string, Record<string, Schema | undefined>>;
  secured: boolean; logins: Login[];
}

const Ajv2020 = (Ajv2020Module as unknown as { default: typeof Ajv2020Module.default }).default ?? Ajv2020Module;
const addFormats = (addFormatsModule as unknown as { default: typeof addFormatsModule.default }).default ?? addFormatsModule;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const isObj = (x: unknown): x is Record<string, Json> => typeof x === 'object' && x !== null && !Array.isArray(x);

export class Spec {
  readonly title: string;
  readonly ops: Op[] = [];
  readonly prefixes: string[];
  /** Which option to take where the spec offers several (oneOf, anyOf). */
  branch = 0;
  /** Only these are tested. The others may still be used to create or find something. */
  focus?: Set<Op>;
  private ajv: Record<Side, InstanceType<typeof Ajv2020>>;
  private exact: Record<Side, InstanceType<typeof Ajv2020>>;
  private compiled = new Map<string, ValidateFunction>();

  constructor(private doc: Json) {
    if (typeof doc?.swagger === 'string') throw new Error('This is a Swagger 2.0 file. Convert it to OpenAPI 3 first: npx swagger2openapi spec.yaml -o openapi.yaml');
    if (typeof doc?.openapi !== 'string' || !doc.openapi.startsWith('3')) throw new Error('This does not look like an OpenAPI 3 file');
    if (/"\$ref":\s*"(?!#)/.test(JSON.stringify(doc))) throw new Error('This spec is split over several files. Join them first: npx @redocly/cli bundle openapi.yaml -o bundled.yaml');
    // "servers" often adds a prefix such as /v1 to every path.
    this.prefixes = [...new Set((Array.isArray(doc.servers) ? doc.servers : []).flatMap((s: Json) => { try { const p = new URL(String(s?.url ?? '/').replace(/\{(\w+)\}/g, (_, v: string) => String(s.variables?.[v]?.default ?? '')), 'http://x').pathname.replace(/\/+$/, ''); return /[{}]|%7B/i.test(p) ? [] : [p]; } catch { return []; } }))] as string[];
    this.title = String(doc.info?.title ?? 'API');
    const make = (side: Side, formats: boolean): InstanceType<typeof Ajv2020> => {
      const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: formats, unicodeRegExp: false, logger: false });
      if (formats) addFormats(ajv);
      ajv.addSchema({ $id: `spec:${side}`, components: { schemas: Object.fromEntries(Object.entries<Schema>(doc.components?.schemas ?? {}).map(([k, s]) => [k, bare(this.norm(s, side))])) } });
      return ajv;
    };
    this.ajv = { request: make('request', false), response: make('response', false) };
    this.exact = { request: make('request', true), response: make('response', true) };
    this.read();
  }

  /** Follows "#/..." for anything. */
  at(ref: string): Json {
    const hit = ref.replace(/^#\//, '').split('/').reduce<Json>((o, k) => o?.[decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~')], this.doc);
    if (hit === undefined) throw new Error(`The spec points to ${ref}, which does not exist`);
    return hit;
  }
  private follow(x: Json): Json { let n = 0; while (isObj(x) && typeof x.$ref === 'string' && n++ < 20) x = this.at(x.$ref); return x; }

  /** Turns OpenAPI 3.0 habits (nullable, boolean exclusiveMinimum) into plain JSON Schema. */
  private norm(s: Json, side: Side, depth = 0): Json {
    if (!isObj(s) || depth > 40) return s;
    const o: Schema = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === '$ref') {
        if (typeof v !== 'string') continue;
        if (v.startsWith('#/components/schemas/') && v.split('/').length === 4) o.$ref = `spec:${side}${v}`;
        else Object.assign(o, this.norm(this.at(v), side, depth + 1));
      } else if (['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'].includes(k) && isObj(v)) o[k] = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, this.norm(x, side, depth + 1)]));
      else if (['items', 'additionalProperties', 'not', 'contains', 'if', 'then', 'else', 'propertyNames', 'unevaluatedProperties'].includes(k)) o[k] = this.norm(v, side, depth + 1);
      else if (['allOf', 'anyOf', 'oneOf', 'prefixItems'].includes(k) && Array.isArray(v)) o[k] = v.map((x) => this.norm(x, side, depth + 1));
      else if (!['discriminator', 'xml', 'externalDocs', '$id', '$schema', 'id'].includes(k) || k === 'id' && typeof v !== 'string') o[k] = v;
    }
    if (o.required === true || o.required === false) delete o.required;
    for (const [flag, limit] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']] as const) {
      if (o[flag] === true) { o[flag] = o[limit]; delete o[limit]; } else if (o[flag] === false) delete o[flag];
    }
    const skip = side === 'request' ? 'readOnly' : 'writeOnly';
    if (isObj(o.properties) && Array.isArray(o.required)) o.required = o.required.filter((k: string) => this.follow(s.properties?.[k])?.[skip] !== true && s.properties?.[k]?.[skip] !== true);
    if (s.nullable === true) {
      delete o.nullable;
      if (typeof o.type === 'string') { o.type = [o.type, 'null']; if (Array.isArray(o.enum) && !o.enum.includes(null)) o.enum = [...o.enum, null]; }
      else return { anyOf: [o, { type: 'null' }] };
    }
    return o;
  }

  /** What is wrong with a value, or an empty list. `formats` also checks things like date-time. */
  errors(schema: Schema, value: Json, side: Side, formats = true): string[] {
    const key = `${side}${formats}${JSON.stringify(schema)}`;
    let v = this.compiled.get(key);
    if (!v) { v = (formats ? this.exact : this.ajv)[side].compile(bare(schema)); this.compiled.set(key, v); }
    if (v(value)) return [];
    return [...new Set((v.errors ?? []).map((e) => `${e.instancePath ? e.instancePath.slice(1).replace(/\//g, '.') : 'the body'} ${e.message}`))];
  }

  /** The schema with $ref and allOf worked in, and one branch chosen where there are several. */
  flat(schema: Schema, depth = 0): Schema {
    if (!isObj(schema) || depth > 12) return {};
    let s: Schema = schema;
    if (typeof s.$ref === 'string') {
      const [, side, name] = s.$ref.match(/^spec:(\w+)#\/components\/schemas\/(.+)$/) ?? [];
      const target = this.norm(this.at(`#/components/schemas/${name}`), side as Side);
      const { $ref: _ref, ...rest } = s;
      s = { ...this.flat(target, depth + 1), ...rest };
    }
    const branches = s.anyOf ?? s.oneOf;
    if (Array.isArray(branches)) {
      const { anyOf: _a, oneOf: _o, ...rest } = s;
      const real = branches.filter((b) => b?.type !== 'null');
      const nullable = real.length < branches.length;
      const chosen = this.flat(real[this.branch % real.length] ?? {}, depth + 1);
      s = merge(chosen, rest);
      if (nullable) s.canBeNull = true;
    }
    if (Array.isArray(s.allOf)) { const { allOf, ...rest } = s; s = [...allOf.map((x: Schema) => this.flat(x, depth + 1))].reduce(merge, rest); }
    if (Array.isArray(s.type)) { if (s.type.includes('null')) s = { ...s, canBeNull: true }; s = { ...s, type: s.type.find((t: string) => t !== 'null') }; }
    if (!s.type) s = { ...s, type: s.properties || s.additionalProperties !== undefined ? 'object' : s.items ? 'array' : s.pattern || s.minLength || s.maxLength ? 'string' : s.minimum !== undefined || s.maximum !== undefined ? 'number' : undefined };
    return s;
  }

  private read(): void {
    const { doc } = this;
    const schemes: Record<string, Json> = doc.components?.securitySchemes ?? {};
    for (const [path, raw] of Object.entries<Json>(doc.paths ?? {})) {
      const item = this.follow(raw);
      for (const method of METHODS) {
        const op = item?.[method];
        if (!isObj(op)) continue;
        const params = new Map<string, Param>();
        for (const r of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
          const p = this.follow(r);
          if (!isObj(p) || !p.name) continue;
          const schema = p.schema ?? (Object.values<Json>(p.content ?? {})[0]?.schema);
          params.set(`${p.in}:${p.name}`, { name: p.name, in: p.in as Place, required: p.required === true || p.in === 'path', schema: this.norm(schema ?? {}, 'request'), example: p.example ?? this.firstExample(p.examples), explode: p.explode ?? (p.in === 'query' || p.in === 'cookie') });
        }
        for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) if (!params.has(`path:${name}`)) params.set(`path:${name}`, { name: name!, in: 'path', required: true, schema: { type: 'string' }, explode: false });

        const body = this.follow(op.requestBody);
        const content: Record<string, Json> = body?.content ?? {};
        const pick = (re: RegExp): string | undefined => Object.keys(content).find((m) => re.test(m));
        const mime = pick(/^application\/(?:[\w.+-]+\+)?json\b/i) ?? pick(/^application\/x-www-form-urlencoded/i) ?? pick(/^multipart\/form-data/i) ?? (content['*/*'] ? '*/*' : undefined);
        const media = mime ? content[mime] : undefined;

        const responses: Op['responses'] = {};
        for (const [code, r] of Object.entries<Json>(op.responses ?? {})) responses[code.toUpperCase()] = Object.fromEntries(Object.entries<Json>(this.follow(r)?.content ?? {}).map(([m, c]) => [m.toLowerCase(), c?.schema && this.norm(c.schema, 'response')]));

        const needs: Json[] = op.security ?? doc.security ?? [];
        const secured = needs.length > 0 && !needs.some((n) => Object.keys(n).length === 0);
        this.ops.push({
          id: op.operationId ?? `${method.toUpperCase()} ${path}`, method: method.toUpperCase(), path, params: [...params.values()], responses, secured,
          logins: secured ? needs.flatMap((n) => Object.keys(n)).flatMap((n) => { const s = this.follow(schemes[n]); return s?.type === 'apiKey' ? [{ header: s.name, place: s.in }] : s ? [{ header: 'Authorization', place: 'header' as const }] : []; }) : [],
          ...(media && { body: { required: body.required === true, mime: mime === '*/*' ? 'application/json' : mime!, kind: /urlencoded/i.test(mime!) ? 'form' as const : /multipart/i.test(mime!) ? 'multipart' as const : 'json' as const, schema: this.norm(media.schema ?? {}, 'request'), example: media.example ?? this.firstExample(media.examples) } }),
          ...(!media && Object.keys(content).length && { otherBody: Object.keys(content)[0]! }),
        });
      }
    }
    if (!this.ops.length) throw new Error('The spec has no operations to test');
  }
  private firstExample(x: Json): Json { const e = this.follow(Object.values<Json>(isObj(x) ? x : {})[0]); return e?.value; }
}

/** Without examples, because the validator would read an "id" inside one as part of the schema. */
function bare(s: Json): Json {
  if (!isObj(s)) return s;
  return Object.fromEntries(Object.entries(s).filter(([k]) => !['example', 'examples', 'default', '$anchor', '$dynamicAnchor'].includes(k) && !k.startsWith('x-')).map(([k, v]) => [k,
    ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'].includes(k) && isObj(v) ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, bare(x)])) : Array.isArray(v) && ['allOf', 'anyOf', 'oneOf', 'prefixItems'].includes(k) ? v.map(bare) : ['enum', 'const', 'required', 'type'].includes(k) ? v : bare(v)]));
}

function merge(a: Schema, b: Schema): Schema {
  const o: Schema = { ...a, ...b };
  if (a.properties || b.properties) o.properties = { ...a.properties, ...b.properties };
  if (a.required || b.required) o.required = [...new Set([...(a.required ?? []), ...(b.required ?? [])])];
  if (a.canBeNull && b.type) delete o.canBeNull;
  return o;
}

export async function loadSpec(from: string, read: (p: string) => string): Promise<Spec> {
  let text: string;
  if (/^https?:/i.test(from)) {
    const r = await fetch(from, { signal: AbortSignal.timeout(15_000) }).catch((e: Error) => { throw new Error(`Could not open ${from}: ${(e.cause as Error)?.message ?? e.message}`); });
    if (!r.ok) throw new Error(`Could not open ${from}: it answered ${r.status}`);
    text = await r.text();
  } else text = read(from);
  let doc: Json;
  try { doc = parse(text, { maxAliasCount: 1000 }); } catch (e) { throw new Error(`${from} is not valid YAML or JSON: ${(e as Error).message.split('\n')[0]}`); }
  return new Spec(doc);
}
