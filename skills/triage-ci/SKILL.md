---
name: triage-ci
description: Work out why a CI run or test suite is red. Groups failed tests by cause and says whether to look at the app, the test or the environment. Use when the user asks why tests or a build failed, has many failing tests, or shares a JUnit XML report.
argument-hint: "[report.xml | folder] [--base main]"
---

# Triage a failed test run

## 1. Get the report

Use `$ARGUMENTS` if given. Otherwise look for JUnit XML in the usual places: `test-results`, `results`, `reports`, `target/surefire-reports`, `build/test-results`. For a GitHub run, `gh run download` fetches the uploaded reports.

If there is none, run the tests again with the JUnit reporter switched on: `--reporter=junit` for Playwright and Vitest, `--junitxml=report.xml` for pytest. Maven and Gradle write it by default.

## 2. Group and sort

```bash
node "${CLAUDE_PLUGIN_ROOT}/packages/ci-triage/dist/cli.mjs" <report or folder> --base <default branch> --format json
```

Leave `--base` out when the failure has nothing to do with a branch, such as a nightly run.

## 3. Check each group before you trust it

The tool reads patterns. You can read the code. For each group, open one failing test and the code it runs:

- **App**: find the line that causes it. If the new behaviour looks intended, say that the test is outdated instead.
- **Test**: confirm that the edit or name in the test is wrong, not the app.
- **Environment**: name what is down or missing. Do not suggest a change to the app or the test.
- **Not sure**: this is your main job. Compare the expected value with the requirement, the docs, or the code history (`git log -p` on that line). If you still cannot tell, say what the user should check.

Correct the tool where it is wrong, and say that you did.

## 4. Report

Start with one sentence: how many tests failed, for how many reasons, and whether the change is safe to merge. Then list the groups, most urgent first, each with the cause, the evidence and the next step. Merge groups that share one cause.

## 5. Fix only when asked

- Never change an expected value just to make a test pass.
- Do not add a retry, a sleep or a longer timeout to hide a failure.
- For an app problem, offer to write it up with the `write-bug` skill if there is a Playwright trace.
