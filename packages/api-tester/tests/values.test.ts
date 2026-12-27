import { describe, expect, it } from 'vitest';
import { Spec } from '../src/spec.js';
import { fromPattern, make, sized } from '../src/values.js';

const spec = (schemas: object = {}, openapi = '3.0.3') => new Spec({ openapi, paths: { '/x': { get: { responses: {} } } }, components: { schemas } });

describe('text for a pattern', () => {
  it.each(['^[A-Z]{3}-\\d{4}$', '^[a-z0-9-]+$', '^(foo|bar)_\\w{2,5}$', '^\\+?[1-9]\\d{7,14}$', '^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$', '^#[0-9a-fA-F]{6}$', '[A-Z]'])('%s', (p) => expect(fromPattern(p)).toMatch(new RegExp(p)));
  it('can be an exact length', () => expect(fromPattern('^[A-Z0-9]+$', 12)).toHaveLength(12));
  it('is left out when unsure', () => expect(fromPattern('^(?=.*\\d)(?=.*[a-z]).{8,}$')).toBeUndefined());
});

describe('values', () => {
  it('keeps a long email address valid', () => {
    const e = sized({ type: 'string', format: 'email' }, 80)!;
    expect(e).toHaveLength(80);
    expect(e.split('@')[0]!.length).toBeLessThanOrEqual(64);
  });
  it.each([
    ['nullable and boolean limits from 3.0', '3.0.3', { type: 'object', required: ['n', 'z'], properties: { n: { type: 'integer', minimum: 5, exclusiveMinimum: true }, z: { type: 'string', nullable: true, enum: ['a'] } } }],
    ['unions from 3.1', '3.1.0', { type: 'object', required: ['n'], properties: { n: { anyOf: [{ type: 'number', exclusiveMinimum: 5 }, { type: 'null' }] } } }],
    ['steps', '3.1.0', { type: 'integer', minimum: 7, multipleOf: 5 }],
    ['lists without repeats', '3.0.3', { type: 'array', minItems: 3, uniqueItems: true, items: { type: 'string' } }],
    ['allOf', '3.0.3', { allOf: [{ $ref: '#/components/schemas/A' }, { type: 'object', required: ['b'], properties: { b: { type: 'boolean' } } }] }],
    ['a tree that contains itself', '3.0.3', { $ref: '#/components/schemas/Tree' }],
  ])('fits %s', (_, version, schema) => {
    const s = spec({ A: { type: 'object', required: ['a'], properties: { a: { type: 'string', format: 'uuid' } } }, Tree: { type: 'object', required: ['name', 'children'], properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#/components/schemas/Tree' } } } }, X: schema }, version);
    const ref = { $ref: 'spec:request#/components/schemas/X' };
    expect(s.errors(ref, make(s, ref, { n: 1, all: true }), 'request')).toEqual([]);
  });
});

describe('unreadable specs', () => {
  it.each([[{ swagger: '2.0' }, /swagger2openapi/], [{ hello: 1 }, /does not look like/], [{ openapi: '3.0.0', paths: {} }, /no operations/], [{ openapi: '3.0.0', paths: { '/a': { $ref: './a.yaml' } } }, /several files/]])('%j', (d, m) => expect(() => new Spec(d)).toThrow(m));
});
