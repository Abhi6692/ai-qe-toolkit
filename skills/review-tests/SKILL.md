---
name: review-tests
description: Review JavaScript or TypeScript tests for false confidence. Finds weak assertions, swallowed failures, checks that were loosened to make a test pass, and bugs the tests would miss. Use when the user asks to review tests, check AI-written tests, or asks whether tests are any good.
argument-hint: "[path | --base main]"
---

# Review tests

Find tests that pass but prove little, then help the user fix them.

## 1. Run the checker

Pick the scope from what the user asked: `$ARGUMENTS`

- A path was given: review that path.
- The user is on a branch or talks about a change or pull request: use `--base <default branch>`.
- Otherwise: review the current folder.

```bash
node "${CLAUDE_PLUGIN_ROOT}/packages/test-reviewer/dist/cli.mjs" <path or --base main> --format json --fail-on none
```

It reads files ending in `.test`, `.spec`, `.cy` or `.e2e`, and anything in `__tests__`. For other names, pass the files themselves.

## 2. Judge each finding

The checker matches patterns, so some findings will be wrong. For each error and warning, read the test and the code it covers, then sort it:

- **Real**: a bug in the code could slip past this test. Name that bug.
- **Fine as it is**: say why in one line. Do not "fix" it.

For `expected-changed`, `assertion-weakened`, `assertion-removed` and `newly-skipped`, find out why the check changed. Look at the source change and any requirement you can find. If you cannot tell whether the test or the code was wrong, ask the user. Never assume the new value is right.

## 3. Plant bugs, if the project can

If `@stryker-mutator/core` is in the project, offer to run it. It can take minutes, so ask first and limit it to the files under review in the Stryker config.

```bash
node "${CLAUDE_PLUGIN_ROOT}/packages/test-reviewer/dist/cli.mjs" <path> --run-mutation --format json --fail-on none
```

Each survivor is a bug the tests did not notice. Some survivors behave the same as the original code. Say so when that is the case.

## 4. Report

Lead with the answer: can these tests be trusted, and what is the worst gap? Then list the real findings, worst first, each with the test name, line, the bug it would miss and the stronger assertion. Finish with a count of findings you judged fine.

## 5. Fix only when asked

- Take expected values from requirements, docs or the user. **Do not copy whatever the code returns today**: that turns a bug into a passing test.
- If a stronger test fails, stop and report a possible product bug. Do not adjust the test to pass.
- Run the changed tests and show the result.
