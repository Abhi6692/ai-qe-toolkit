import { parse, type ParserPlugin } from '@babel/parser';

/** Minimal structural node type: enough to walk any Babel AST. */
export interface Node {
  type: string;
  start: number;
  end: number;
  loc: { start: { line: number } };
  [key: string]: any;
}

export function parseSource(code: string, file: string): Node {
  const plugins: ParserPlugin[] = ['decorators'];
  const ts = /\.[cm]?tsx?$/.test(file);
  if (ts) plugins.push('typescript');
  // <T>x casts are only legal outside .tsx, so JSX stays off for plain TypeScript.
  if (!ts || file.endsWith('x')) plugins.push('jsx');
  return parse(code, {
    sourceType: 'unambiguous',
    allowReturnOutsideFunction: true,
    errorRecovery: true,
    plugins,
  }) as unknown as Node;
}

const isNode = (v: unknown): v is Node => !!v && typeof (v as Node).type === 'string';

export function children(node: Node): Node[] {
  const out: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key.endsWith('Comments')) continue;
    if (Array.isArray(value)) out.push(...value.filter(isNode));
    else if (isNode(value)) out.push(value);
  }
  return out;
}

/** Depth-first walk. Return false from the visitor to skip a node's children. */
export function walk(node: Node, visit: (n: Node, ancestors: Node[]) => boolean | void, ancestors: Node[] = []): void {
  if (visit(node, ancestors) === false) return;
  const next = [...ancestors, node];
  for (const child of children(node)) walk(child, visit, next);
}

/** Strips await, parentheses and TypeScript casts. */
export function unwrap(node: Node): Node {
  let n = node;
  for (;;) {
    if (n.type === 'AwaitExpression') n = n.argument;
    else if (['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression'].includes(n.type)) n = n.expression;
    else return n;
  }
}

/** Names in a call or member chain, left to right: test.describe.only -> [test, describe, only]. */
export function chain(node: Node): string[] {
  const n = unwrap(node);
  if (n.type === 'Identifier') return [n.name];
  if (n.type === 'ThisExpression') return ['this'];
  if (n.type === 'CallExpression' || n.type === 'OptionalCallExpression') return chain(n.callee);
  if (n.type === 'TaggedTemplateExpression') return chain(n.tag);
  if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
    const prop = n.computed ? '[]' : (n.property.name ?? '');
    return [...chain(n.object), prop];
  }
  return [''];
}

export const isFn = (n?: Node): boolean => n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression';
export const isCall = (n: Node): boolean => n.type === 'CallExpression' || n.type === 'OptionalCallExpression';
