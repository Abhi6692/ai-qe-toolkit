export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  rule: string;
  severity: Severity;
  file: string;
  line: number;
  test?: string;
  message: string;
  fix: string;
}

export interface Assertion {
  /** Matcher name, e.g. toBe, or the helper's name. */
  matcher: string;
  negated: boolean;
  /** Source text of the value under test, and of the expected arguments. */
  actual: string;
  expected: string;
  strength: 'strong' | 'weak' | 'snapshot';
  conditional: boolean;
  line: number;
}

export interface TestCase {
  /** describe > describe > title */
  name: string;
  title: string;
  line: number;
  skipped: boolean;
  focused: boolean;
  assertions: Assertion[];
}

export interface FileReview {
  tests: TestCase[];
  findings: Finding[];
}

export interface Survivor {
  file: string;
  line: number;
  mutator: string;
  original: string;
  replacement: string;
  /** False when no test ran the mutated code at all. */
  covered: boolean;
}

export interface MutationResult {
  score: number;
  detected: number;
  valid: number;
  survivors: Survivor[];
}
