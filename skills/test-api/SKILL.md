---
name: test-api
description: Test a running REST API against its OpenAPI (Swagger) spec, check each finding, and report the real bugs. Tries limits, missing and wrong fields, unknown ids, missing logins and answer formats. Use when the user wants to test an API, check that an API matches its spec, or find bugs in an endpoint.
argument-hint: "<openapi file or url> <address of the running API>"
---

# Test an API against its spec

`TOOL` below stands for `node "${CLAUDE_PLUGIN_ROOT}/packages/api-tester/dist/cli.mjs"`.

## 1. Know what you are pointing at

Take the spec and the address from `$ARGUMENTS`, or find them in the project. The tool needs OpenAPI 3.0 or 3.1 in one file.

It sends real requests. On a local address it creates data, and changes and deletes what it created. On any other address it only reads. Before you use `--allow-changes` or `--throwaway`, ask the user whether this is a test system and whether its data matters. Never use them on production. A local address can still lead to a shared database or a tunnel, so ask if you are not sure.

If the API needs a login, ask the user to set `API_AUTH` in the terminal rather than paste a token into the chat.

## 2. Run it

```bash
TOOL <spec> --url <address> --format json
```

- Each finding has a `kind`: `bug` (the API breaks its own spec), `question` (either side may be wrong) or `spec` (something the spec leaves out).
- `untested` lists what could not be tested, and why. Try to fix those first: a real id with `--param orderId=...`, a login, or an address with the right prefix.
- Use `--only "POST /orders"` to repeat a part.

## 3. Check every finding

The spec is only what someone wrote down. For each finding:

1. Send its `curl` again. Does it happen twice?
2. Read the code behind it if you have it. Is the API wrong, or the spec? "Works without a login" may be a public page that the spec wrongly marks as private.
3. Drop it if it does not hold up, and say that you did.

Findings with one cause are one bug. Never call something a bug because it looks unusual: it has to break the spec, or a rule the user confirms.

## 4. Test what a spec cannot say

The tool knows nothing about the business. Think of the rules it can't see and try them with `curl`, for example: does the total add up, can one user open another user's order, can a cancelled order be paid, what happens when the same request arrives twice? Keep to test data and to what the user allowed.

If a rule is not written anywhere, ask. Do not invent it.

## 5. Report

Start with how many operations were tested and which were not. Then the bugs, worst first, each with the request, what came back and what should have. Then the questions for whoever owns the spec. "No bugs found" means none in what was tested, so say what that was.

For a file to share or to use in CI:

```bash
TOOL <spec> --url <address> --out api-report
```

That writes `report.md`, `junit.xml` and `findings.json`. Answers from the API are quoted in them, so look for personal data before sharing.
