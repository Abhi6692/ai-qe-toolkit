---
name: write-bug
description: Turn a failed Playwright test or trace.zip into a clear bug report with steps, expected, actual and evidence. Use when the user asks to write or file a bug, explain a failed Playwright run, or shares a Playwright trace.
argument-hint: "[trace.zip | test-results folder]"
---

# Write a bug report

## 1. Find the trace

Use `$ARGUMENTS` if given. Otherwise look for `test-results/**/trace.zip`. If there is none, tell the user to set `use: { trace: 'retain-on-failure' }` in the Playwright config and run the test again.

## 2. Draft it

```bash
node "${CLAUDE_PLUGIN_ROOT}/packages/bug-writer/dist/cli.mjs" <trace.zip or folder> --out bug-reports
```

The draft is built from what the browser recorded. Passwords, tokens and card numbers are already hidden. **Do not open the trace yourself to fill gaps**: it holds the hidden values in plain text.

## 3. Decide whether it is a product bug

Read the failing test and the code behind it, then say which of these it is and why, in one line:

- **Product bug**: the app does something wrong.
- **Test problem**: a stale locator, a wrong expected value, a missing wait.
- **Environment**: the app or a service was not reachable.

A "Check first" note in the draft is a hint, not a verdict. If it is not a product bug, say so and stop. Do not polish a report nobody should file.

## 4. Improve the draft

- Rewrite the title so that someone who has not seen the test understands the problem: what is wrong, where, and when.
- Cut steps that do not matter to the bug. Keep every step needed to reach it.
- Replace the raw locators and test wording with what a user sees.
- If the code shows the likely cause, add it under "Possible cause" with file and line. Mark it as likely, not certain.
- Combine reports that share one cause.

Keep to what the trace, the test and the code show. Never invent severity, frequency, build number or impact: leave those boxes for the user.

## 5. Hand over

Show the finished report, and remind the user to look at the screenshot, because pictures are not cleaned. File it in a tracker only when the user asks, after they have seen the final text.
