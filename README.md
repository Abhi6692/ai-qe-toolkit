# ai-qe-toolkit

[![CI](https://github.com/Abhi6692/ai-qe-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/Abhi6692/ai-qe-toolkit/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**AI-assisted testing tools for quality engineers, in one Claude Code plugin.** Every tool also runs from the command line and in CI, so you can use it without Claude.

## First tool: AI Test Reviewer

AI writes tests quickly. Many of them pass, reach full coverage and would still miss a real bug. This tool finds them.

The demo in this repo has two test suites for the same small shopping cart. Both have ten tests, all passing, with 100% line coverage:

| Suite | Tests passing | Line coverage | Planted bugs caught |
|---|---|---|---|
| Typical weak AI-written tests | 10 of 10 | 100% | **12 of 38 (31.6%)** |
| Same scenarios after the review | 10 of 10 | 100% | **37 of 38 (97.4%)** |

The weak suite was written to be weak, using habits common in generated tests. The numbers come from [StrykerJS](https://stryker-mutator.io) and you can reproduce them with `npm run demo:mutation`.

The one bug the improved suite still misses is in `checkout`: delivery is worked out on the amount after the discount, and no test has a discount that takes an order below 500. Finding that is what the tool is for.

## Install

In Claude Code:

```
/plugin marketplace add Abhi6692/ai-qe-toolkit
/plugin install ai-qe-toolkit@ai-qe-toolkit
```

Then ask for a review in your own words, or run:

```
/ai-qe-toolkit:review-tests src/checkout
/ai-qe-toolkit:review-tests --base main
```

You also get a `test-reviewer` agent. Ask Claude to use it after it writes or fixes tests, so that the reviewer is not the author.

## Use it without Claude

You need Node 20 or later. No API key, and your code stays on your machine.

```bash
git clone https://github.com/Abhi6692/ai-qe-toolkit
node ai-qe-toolkit/packages/test-reviewer/dist/cli.mjs path/to/tests
```

```text
examples/shop/tests/ai-written/cart.test.ts
  ✘ error   line 35  swallowed-failure  "cart > throws for an unknown coupon"
             This assertion sits in a `try` whose `catch` hides the failure.
             Fix: Remove the try/catch, or rethrow in the catch.
  ▲ warning line 12  weak-assertions  "cart > calculates the subtotal"
             Only checks that something exists or ran (toBeTruthy), not that it is correct.
             Fix: Assert the exact value, text or arguments you expect.
```

In GitHub Actions, findings appear as notes on the pull request:

```yaml
- uses: actions/checkout@v5
  with:
    fetch-depth: 0
- uses: Abhi6692/ai-qe-toolkit/packages/test-reviewer@main
  with:
    base: origin/main
    fail-on: none   # report only; use "error" to block the merge
```

## What it finds

**Tests that cannot catch much**

| Rule | Level | Meaning |
|---|---|---|
| `no-assertion` | error | The test checks nothing |
| `always-true` | error | `expect(x).toBe(x)`, `expect(true).toBe(true)` |
| `swallowed-failure` | error | An assertion inside a `try` whose `catch` hides it |
| `missing-await` | error | An async assertion nobody waits for |
| `tests-the-mock` | error | Checks what a mock was told to return |
| `focused-test` | error | `.only` left in |
| `weak-assertions` | warning | Only checks that something exists |
| `conditional-assertion` | warning | Every assertion sits behind an `if` |
| `snapshot-only` | warning | Only a stored snapshot is checked |
| `duplicate-test` | warning | Same body as another test |
| `happy-path-only`, `called-only`, `only-no-throw`, `title-mismatch`, `skipped-test` | info | Worth a look |

**Edits that make a test easier to pass** (with `--base`)

An AI agent or self-healing tool can "fix" a failing test by loosening it. That hides a real bug.

| Rule | Level | Meaning |
|---|---|---|
| `expected-changed` | error, or warning if source files changed too | The expected value was edited |
| `assertion-weakened` | error | `toBe(290)` became `toBeDefined()` |
| `assertion-removed` | error | A check is gone |
| `newly-skipped` | error | The test ran before and is now skipped |
| `test-removed` | warning | The test was deleted or renamed |

**Bugs your tests miss** (with `--run-mutation`)

Runs your project's StrykerJS, which plants small bugs in the code, and lists those no test noticed.

It works with Vitest, Jest, Playwright, Mocha/Chai, Cypress and `node:assert` in JavaScript and TypeScript. To silence one finding, write `// qe-ignore rule-name` on the line above.

## How accurate is it?

I ran it on four open-source applications it had not been tuned on: Actual Budget, Outline, Immich and Mattermost Desktop. That is 1,509 test files and 17,478 tests, with 260 errors and warnings. In a random sample of 40:

| | Findings |
|---|---|
| Right | 26 (65%) |
| Debatable | 5 (13%) |
| Wrong | 9 (23%) |

Seven of the nine wrong ones had one cause: Vitest's `expect.element` syntax, which is now supported. The table shows the result **before** that fix. The labels were made by an AI assistant (Claude), not by independent reviewers. Every one is in [docs/accuracy-sample.csv](docs/accuracy-sample.csv) for you to check.

So treat a finding as a question, not a verdict. In Claude Code, the skill asks Claude to read each test and drop findings that don't hold up. That step has not been measured yet.

## How it works

```mermaid
flowchart LR
  T[Test files] --> P[Parse]
  G[Same files on main] --> D[Compare]
  P --> R[Rules]
  P --> D
  S[StrykerJS report] --> O
  R --> O[Terminal · Markdown · JSON · PR notes]
  D --> O
  O --> C[Claude reads each finding,<br/>drops the wrong ones, suggests fixes]
```

The checker is plain code with no AI in it: same input, same result. Claude comes in afterwards, to judge the findings and propose stronger tests.

## Limits

- JavaScript and TypeScript only. Java and Python are not supported.
- It reads one file at a time. If a custom helper from another file does the asserting, it may report `no-assertion`. Helpers named `assert…`, `expect…`, `verify…` or `check…` are recognised.
- It cannot know your requirements. A strong assertion on the wrong value looks fine to it.
- `--base` matches tests by name, so a renamed test shows as removed.
- Mutation testing is slow on large projects. Limit `mutate` in your Stryker config.

## Roadmap

- [x] **v0.1** AI Test Reviewer
- [ ] **v0.2** Bug Report Writer: a Playwright trace in, a clear bug report out
- [ ] **v0.3** CI failure triage with a published accuracy score, from [ai-ci-triage-bot](https://github.com/Abhi6692/ai-ci-triage-bot)
- [ ] **v0.4** [story-to-tests](https://github.com/Abhi6692/story-to-tests), [api-test-agent](https://github.com/Abhi6692/api-test-agent) and [llm-eval-harness](https://github.com/Abhi6692/llm-eval-harness)

## Development

```bash
npm install
npm test                 # the reviewer's own tests
npm run demo             # review the weak demo suite
npm run demo:mutation    # mutation scores for both suites
npm run build            # rebuild packages/test-reviewer/dist (commit the result)
```

MIT © Abhishek Sarkar. The bundled CLI includes [@babel/parser](https://github.com/babel/babel) (MIT).
