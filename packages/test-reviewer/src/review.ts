import { chain, isCall, isFn, parseSource, unwrap, walk, type Node } from './ast.js';
import type { Assertion, FileReview, Finding, Severity, TestCase } from './types.js';

const WEAK = new Set([
  'toBeDefined', 'toBeTruthy', 'toBeInstanceOf', 'toBeTypeOf', 'toHaveBeenCalled', 'toBeCalled',
  'toBeAttached', 'toBeVisible', 'toBeInTheDocument', 'toExist', 'toBeOk',
]);
const WEAK_WHEN_NEGATED = new Set(['toBeNull', 'toBeUndefined', 'toBeNullable', 'toThrow', 'toThrowError', 'toBeEmpty', 'toBeFalsy', 'toBeNaN']);
const SNAPSHOT = new Set(['toMatchSnapshot', 'toThrowErrorMatchingSnapshot', 'toHaveScreenshot']);
const GENERIC_CLASS = /^(Object|Array|Error|Function|Promise|Date|Map|Set)$/;
/** Playwright matchers that return a promise. */
const WEB_FIRST = /^to(BeAttached|BeChecked|BeDisabled|BeEditable|BeEmpty|BeEnabled|BeFocused|BeHidden|BeInViewport|BeVisible|ContainText|ContainClass|HaveAccessible\w+|HaveAttribute|HaveClass|HaveCount|HaveCSS|HaveId|HaveJSProperty|HaveRole|HaveScreenshot|HaveText|HaveValues?|HaveTitle|HaveURL|MatchAriaSnapshot|BeOK)$/;
const HELPER = /^(assert|expect|verify|check|should|validate|ensure)([A-Z_]|$)/;
const TEXT_QUERY = /(Text|Role|Label|Title|Heading|AltText|Placeholder|DisplayValue)/;
/** Waits that prove nothing by themselves. Any other waitForX() fails when X never happens. */
const PLAIN_WAIT = /^waitFor(Timeout|LoadState|Navigation|NextUpdate)?$/;
const NEGATIVE = /\b(invalid|errors?|throws?|rejects?|fail(s|ed|ure)?|empty|null|undefined|missing|zero|negative|not|no|without|never|unauthori[sz]ed|forbidden|denied|boundary|max(imum)?|min(imum)?|limit|exceeds?|duplicate|expired|unknown|malformed|nan)\b|n['’]t\b/i;
const SAYS_THROWS = /\bthrows?\b/i;
/** Any sign that the test looks at an error, however it does so. */
const LOOKS_AT_ERROR = /err|throw|reject|fail|success|status|invalid|issue|response|forbidden/i;
/** Folders and files that hold shared test code rather than code under test. */
const TEST_SUPPORT = /test|spec|helper|fixture|support|page-?object|\/pages?\/|assert/i;
const SAYS_NO_THROW = /(not|n['’]t|never|without|no)\s+(\w+\s+)?(throw|error|crash|reject|fail)/i;

interface Ctx {
  code: string;
  file: string;
  playwright: boolean;
  helpers: Set<string>;
  mocks: Set<string>;
}

export function reviewSource(code: string, file: string): FileReview {
  const ast = parseSource(code, file);
  const ctx: Ctx = {
    code,
    file,
    playwright: /from\s+['"]@playwright\/test['"]|require\(['"]@playwright\/test['"]\)/.test(code),
    helpers: new Set(),
    mocks: new Set(),
  };
  collectDeclarations(ast, ctx);

  const tests: TestCase[] = [];
  const findings: Finding[] = [];
  const bodies = new Map<string, TestCase>();

  const visit = (node: Node, describes: string[], inheritedSkip: boolean): void => {
    walk(node, (n) => {
      if (n === node || !isCall(n)) return;
      const names = chain(n.callee);
      const root = names[0] ?? '';
      const fn = [...n.arguments].reverse().find(isFn) as Node | undefined;

      if (isDescribe(names) && fn) {
        const skip = inheritedSkip || names.some((x) => x === 'skip' || x === 'fixme') || root === 'xdescribe';
        if (names.includes('only') || root === 'fdescribe') add('focused-test', 'error', n, undefined, '`.only` makes CI skip every other test.', 'Remove `.only`.');
        visit(fn.body, [...describes, titleOf(n, ctx)], skip);
        return false;
      }
      if (!isTest(names) || n.arguments.length === 0) return;
      // test.each(table) is itself a call: the outer call, test.each(table)(title, fn), is the test.
      if (names.at(-1) === 'each' && !isCall(unwrap(n.callee)) && n.callee.type !== 'TaggedTemplateExpression') return;
      if (!isTitle(n.arguments[0])) return;

      const title = titleOf(n, ctx);
      const test: TestCase = {
        name: [...describes, title].join(' > '),
        title,
        line: n.loc.start.line,
        skipped: inheritedSkip || names.some((x) => ['skip', 'fixme', 'todo'].includes(x)) || root === 'xit' || root === 'xtest',
        focused: names.includes('only') || root === 'fit',
        assertions: [],
      };
      tests.push(test);
      if (test.focused) add('focused-test', 'error', n, test, '`.only` makes CI skip every other test.', 'Remove `.only`.');
      if (test.skipped) {
        add('skipped-test', 'info', n, test, 'This test never runs.', 'Fix it, or delete it and track the gap.');
        return false;
      }
      if (fn) checkTest(fn, test, text(n.callee, ctx), ctx, add, bodies);
      return false;
    });
  };

  const add = (rule: string, severity: Severity, node: Node, test: TestCase | undefined, message: string, fix: string): void => {
    findings.push({ rule, severity, file, line: node.loc.start.line, test: test?.name, message, fix });
  };
  visit(ast, [], false);

  const active = tests.filter((t) => !t.skipped);
  const hasNegative = active.some((t) => NEGATIVE.test(t.name) || t.assertions.some((a) => /Throw|rejects/i.test(a.matcher) && !a.negated));
  if (active.length >= 3 && !hasNegative) {
    findings.push({
      rule: 'happy-path-only', severity: 'info', file, line: active[0]!.line,
      message: `None of the ${active.length} tests mentions an error, empty, missing or boundary case.`,
      fix: 'Add cases for invalid input, empty values and the limits on each side.',
    });
  }
  return { tests, findings: applyIgnores(findings, code) };
}

type Add = (rule: string, severity: Severity, node: Node, test: TestCase, message: string, fix: string) => void;

function checkTest(fn: Node, test: TestCase, table: string, ctx: Ctx, add: Add, bodies: Map<string, TestCase>): void {
  let callsHelper = false;
  let implicit = false;
  let sawThrowCheck = false;

  walk(fn.body, (n, ancestors) => {
    if (n.type === 'CatchClause' || (n.type === 'Identifier' && n.name === 'fail')) sawThrowCheck = true;
    // Chai style: expect(x).to.be.undefined has no final call.
    if (n.type === 'ExpressionStatement' && n.expression.type === 'MemberExpression' && findExpect(n.expression)) callsHelper = true;
    if (!isCall(n)) return;
    // Only the outermost call of a chain is an assertion: expect(x).toBe(1), not expect(x).
    const parent = ancestors.at(-1);
    if (ctx.helpers.has(chain(n.callee)[0] ?? '')) callsHelper = true;
    if (parent?.type.endsWith('MemberExpression') && parent.object === n) return;

    const names = chain(n.callee);
    const last = names.at(-1) ?? '';
    const expectCall = findExpect(n);
    if (names.some((x) => /^(rejects|toThrow\w*|throws(Async)?)$/.test(x))) sawThrowCheck = true;
    // Testing Library: a bare `await findByText()` or `waitFor(() => getByText())` fails when nothing matches.
    if (/^(get|find)(All)?By/.test(last) && (/^(ExpressionStatement|AwaitExpression)$/.test(parent?.type ?? '') || ancestors.some((p) => isCall(p) && chain(p.callee).at(-1) === 'waitFor'))) {
      if (!ancestors.some((p) => p.type === 'VariableDeclarator')) callsHelper = true;
    }
    if (PLAIN_WAIT.test(last)) implicit = true;
    else if (last.startsWith('waitFor') || (names.length === 1 && /screenshot/i.test(last))) callsHelper = true;

    if (!expectCall || names.length < 2) {
      const root = names[0] ?? '';
      if (root === 'assert' || names.includes('assert')) test.assertions.push(assertCall(n, names, ancestors, ctx));
      else if (last === 'should' || last === 'expect' || names.includes('should') || HELPER.test(last) || ctx.helpers.has(last) || /^(expectTypeOf|assertType)$/.test(root)) callsHelper = true;
      return;
    }
    if (names[0] === 'expect' && names[1] === 'assertions') return;

    const actualNode = unwrap(expectCall.arguments[0] ?? expectCall);
    const negated = names.includes('not');
    const a: Assertion = {
      matcher: last,
      negated,
      actual: text(actualNode, ctx),
      expected: n.arguments.map((x: Node) => text(x, ctx)).join(', '),
      strength: 'strong',
      conditional: isConditional(n, ancestors),
      line: n.loc.start.line,
    };
    a.strength = strengthOf(a, names, actualNode);
    test.assertions.push(a);

    const expectedNode = n.arguments[0] ? unwrap(n.arguments[0]) : undefined;
    if (isTautology(a, actualNode, expectedNode)) {
      add('always-true', 'error', n, test, `\`${short(text(n, ctx))}\` can never fail.`, 'Assert on a value the code under test produced.');
    } else if (isCall(actualNode) && actualNode.callee.type === 'Identifier' && ctx.mocks.has(actualNode.callee.name)) {
      add('tests-the-mock', 'error', n, test, `This checks what the mock \`${actualNode.callee.name}\` was told to return, not your code.`, 'Call the real code and assert on its result.');
    }

    const promised = names.includes('resolves') || names.includes('rejects') || (ctx.playwright && (names.includes('poll') || WEB_FIRST.test(last)));
    if (promised && parent?.type === 'ExpressionStatement') {
      add('missing-await', 'error', n, test, 'This assertion returns a promise nobody waits for, so the test can end before it runs.', 'Add `await`.');
    }
    if (isSwallowed(n, ancestors, ctx) && !/\bexpect\s*\.\s*(assertions|hasAssertions)\b/.test(text(fn.body, ctx))) {
      add('swallowed-failure', 'error', n, test, 'This assertion sits in a `try` whose `catch` hides the failure.', 'Remove the try/catch, or rethrow in the catch.');
    }
  });

  // A type-level test: the compiler does the checking.
  if (/@ts-expect-error|\b(Expect|Equals?|AssertTrue)</.test(text(fn.body, ctx)) || /(^|[/.-])types?(\.|-)(test|spec|d)\b|\.test-d\./.test(ctx.file)) callsHelper = true;

  const { assertions } = test;
  if (assertions.length === 0 && !callsHelper) {
    const softer = implicit || SAYS_NO_THROW.test(test.title);
    add('no-assertion', softer ? 'warning' : 'error', fn, test, 'The test checks nothing. It can only fail if the code throws.', 'Assert on the result or the visible effect.');
  }
  if (assertions.length > 0 && !callsHelper) {
    // expect.assertions(n) fails the test when a condition skips an assertion.
    if (assertions.every((a) => a.conditional) && !/\bexpect\s*\.\s*(assertions|hasAssertions)\b/.test(text(fn.body, ctx))) {
      add('conditional-assertion', 'warning', fn, test, 'Every assertion is behind a condition, so the test passes when the condition is false.', 'Assert the condition itself, or split the test.');
    }
    if (assertions.every((a) => a.strength === 'snapshot')) {
      add('snapshot-only', 'warning', fn, test, 'Only a snapshot is checked. It records whatever the code did, right or wrong.', 'Add an assertion on the value that matters.');
    } else if (assertions.every((a) => a.negated && /^toThrow/.test(a.matcher))) {
      if (!SAYS_NO_THROW.test(test.title)) add('only-no-throw', 'info', fn, test, 'Only checks that nothing is thrown. Fine for a guard function, thin for anything that returns a value.', 'If the call returns or changes something, assert on that too.');
    } else if (assertions.every((a) => /^to(HaveBeen|Be)Called$/.test(a.matcher) && !a.negated)) {
      add('called-only', 'info', fn, test, 'Only checks that a function was called, not with what or how often.', 'Use `toHaveBeenCalledWith(...)` or `toHaveBeenCalledTimes(n)`.');
    } else if (assertions.every((a) => a.strength !== 'strong')) {
      const used = [...new Set(assertions.map((a) => (a.negated ? 'not.' : '') + a.matcher))].join(', ');
      add('weak-assertions', 'warning', fn, test, `Only checks that something exists or ran (${used}), not that it is correct.`, 'Assert the exact value, text or arguments you expect.');
    }
  }
  if (!LOOKS_AT_ERROR.test(text(fn.body, ctx)) && SAYS_THROWS.test(test.title) && !SAYS_NO_THROW.test(test.title) && !sawThrowCheck && !callsHelper) {
    add('title-mismatch', 'info', fn, test, 'The title promises an error, but no error is checked.', 'Use `toThrow` or `rejects`, with the expected message.');
  }

  // Same describe block only: repeating a scenario under another setup is normal.
  const group = test.name.slice(0, test.name.length - test.title.length);
  const body = group + table + text(fn.body, ctx).replace(/\s+/g, ' ');
  const twin = bodies.get(body);
  if (twin && assertions.length > 0) {
    add('duplicate-test', 'warning', fn, test, `Same body as the test on line ${twin.line}${twin.title === test.title ? '' : ` ("${twin.title}")`}.`, 'Make it test what its title says, or delete it.');
  } else bodies.set(body, test);
}

/** Finds functions that assert, and variables that are mocks. */
function collectDeclarations(ast: Node, ctx: Ctx): void {
  walk(ast, (n) => {
    // A function imported from test support code may assert on the test's behalf.
    if (n.type === 'ImportDeclaration' && /^\.|^[@~]\//.test(n.source.value) && TEST_SUPPORT.test(n.source.value)) {
      for (const spec of n.specifiers) ctx.helpers.add(spec.local.name);
      return;
    }
    const name = n.id?.name ?? (n.type === 'ObjectMethod' || n.type === 'ClassMethod' ? n.key?.name : undefined);
    if (!name) return;
    const init = n.type === 'VariableDeclarator' ? n.init : n;
    if (!init) return;
    if (init === n || isFn(init)) {
      if (/\b(expect|assert)\b/.test(ctx.code.slice(init.start, init.end))) ctx.helpers.add(name);
    } else if (/^\s*(vi|jest)\s*\.fn\b/.test(ctx.code.slice(init.start, init.end))) ctx.mocks.add(name);
  });
}

const isTest = (names: string[]): boolean => {
  const [root = '', ...rest] = names;
  return ['it', 'test', 'xit', 'fit', 'xtest'].includes(root) &&
    rest.every((x) => ['only', 'skip', 'fixme', 'todo', 'concurrent', 'sequential', 'each', 'for', 'fails', 'fail', 'failing', 'slow'].includes(x));
};
const isDescribe = (names: string[]): boolean =>
  ['describe', 'xdescribe', 'fdescribe', 'suite', 'context'].includes(names[0] ?? '') || (names[0] === 'test' && names[1] === 'describe');

const isTitle = (n: Node): boolean => ['StringLiteral', 'TemplateLiteral', 'BinaryExpression', 'Identifier', 'MemberExpression'].includes(n.type);

function titleOf(call: Node, ctx: Ctx): string {
  const first = call.arguments[0] as Node | undefined;
  if (!first || isFn(first)) return '(untitled)';
  return first.type === 'StringLiteral' ? first.value : text(first, ctx).replace(/^`|`$/g, '');
}

const text = (n: Node, ctx: Ctx): string => ctx.code.slice(n.start, n.end);
export const short = (s: string, max = 70): string => {
  const one = s.replace(/\s+/g, ' ');
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The expect(...) call at the root of a chain, if there is one. */
function findExpect(call: Node): Node | undefined {
  let n: Node = call;
  for (;;) {
    n = unwrap(n);
    if (isCall(n)) {
      const names = chain(n.callee);
      if (names[0] === 'expect' && (names.length === 1 || (names.length === 2 && ['soft', 'poll', 'element'].includes(names[1]!)))) return n;
      n = n.callee;
    } else if (n.type.endsWith('MemberExpression')) n = n.object;
    else return undefined;
  }
}

function strengthOf(a: Assertion, names: string[], actual: Node): Assertion['strength'] {
  if (SNAPSHOT.has(a.matcher)) return 'snapshot';
  if (names.includes('rejects')) return 'strong';
  // Finding an element by its text or role already checks what the user sees.
  if (/(get|find|query)(All)?By\w*/.test(a.actual) && TEXT_QUERY.test(a.actual)) return 'strong';
  if (actual.type === 'UnaryExpression' && actual.operator === 'typeof') return /function/.test(a.expected) ? 'strong' : 'weak';
  if (a.negated) {
    // "was not called", "is not visible" and "is not defined" are exact claims.
    return WEAK_WHEN_NEGATED.has(a.matcher) ? 'weak' : 'strong';
  }
  if (!WEAK.has(a.matcher)) return 'strong';
  // toBeInstanceOf(Error) says little; toBeInstanceOf(ValidationError) is an exact claim.
  if (a.matcher === 'toBeInstanceOf') return GENERIC_CLASS.test(a.expected) ? 'weak' : 'strong';
  if (a.matcher === 'toBeTruthy') {
    // expect(isValid(x)).toBeTruthy() is exact enough: the value is a yes or no.
    const exact = actual.type === 'BinaryExpression' || actual.type === 'UnaryExpression' || actual.type === 'LogicalExpression' ||
      /^(is|has|can|should|was|did|includes|every|some|test|match|equals|contains|startsWith|endsWith|exists|\w*[eE]qual)/.test(chain(actual).at(-1) ?? '');
    return exact ? 'strong' : 'weak';
  }
  return 'weak';
}

const LITERAL = new Set(['BooleanLiteral', 'NumericLiteral', 'StringLiteral', 'NullLiteral']);

function isTautology(a: Assertion, actual: Node, expected?: Node): boolean {
  if (a.negated) return false;
  if (LITERAL.has(actual.type)) {
    if (a.matcher === 'toBeTruthy') return !!actual.value;
    if (a.matcher === 'toBeDefined') return true;
    return !!expected && LITERAL.has(expected.type) && actual.value === expected.value && /^to(Be|Equal|StrictEqual)$/.test(a.matcher);
  }
  // expect(f()).toBe(f()) can be a real caching or determinism check, so calls are left alone.
  return !!expected && /^to(Be|Equal|StrictEqual)$/.test(a.matcher) && a.actual === a.expected && /^[\w.$]+$/.test(a.actual);
}

function isConditional(node: Node, ancestors: Node[]): boolean {
  const path = [...ancestors, node];
  return ancestors.some((p, i) => {
    const child = path[i + 1];
    if (p.type === 'IfStatement') return child !== p.test && !(p.alternate && bothAssert(p));
    if (p.type === 'LogicalExpression') return child === p.right;
    return p.type === 'ConditionalExpression' && child !== p.test;
  });
}

function bothAssert(node: Node): boolean {
  const has = (n: Node): boolean => {
    let found = false;
    walk(n, (x) => { if (x.type === 'Identifier' && /^(expect|assert)$/.test(x.name)) found = true; });
    return found;
  };
  return has(node.consequent) && has(node.alternate);
}

function isSwallowed(node: Node, ancestors: Node[], ctx: Ctx): boolean {
  const path = [...ancestors, node];
  return ancestors.some((p, i) => {
    if (p.type !== 'TryStatement' || path[i + 1] !== p.block || !p.handler) return false;
    return !/\b(throw|expect|assert|fail|reject|done)\b/.test(text(p.handler.body, ctx));
  });
}

function assertCall(n: Node, names: string[], ancestors: Node[], ctx: Ctx): Assertion {
  const matcher = names.at(-1) ?? 'assert';
  const args = n.arguments.map((x: Node) => text(x, ctx));
  return {
    matcher, negated: false, actual: args[0] ?? '', expected: args.slice(1).join(', '),
    strength: /^(exists|isDefined|isOk|isNotNull)$/.test(matcher) ? 'weak' : 'strong',
    conditional: isConditional(n, ancestors), line: n.loc.start.line,
  };
}

/** `// qe-ignore` or `// qe-ignore rule-name` on the line, or the line above it. */
function applyIgnores(findings: Finding[], code: string): Finding[] {
  const lines = code.split('\n');
  return findings.filter((f) => ![lines[f.line - 1], lines[f.line - 2]].some((l) => {
    const m = l?.match(/\/\/\s*qe-ignore(?:\s+([\w-]+))?/);
    return m && (!m[1] || m[1] === f.rule);
  }));
}
