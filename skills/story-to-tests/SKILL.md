---
name: story-to-tests
description: Turn a user story into test cases that cover every rule, and list what to ask the product owner first. Also checks existing test cases against a story for gaps and made-up requirements. Use when the user shares a user story, acceptance criteria or a ticket and wants test cases, a review of the story, or a coverage check.
argument-hint: "[story.md] [existing-cases.csv|.feature|.json]"
---

# From a story to test cases

`TOOL` below stands for `node "${CLAUDE_PLUGIN_ROOT}/packages/story-tests/dist/cli.mjs"`.

## 1. Plan

Use the story in `$ARGUMENTS`. If it was pasted or comes from a ticket, save it word for word to a file first.

```bash
TOOL plan <story.md> --format json
```

You get the rules (AC2.1, AC2.2, ...), questions, and drafted boundary cases. The tool reads patterns, so compare it with the story: if a rule was split badly or missed, say so and work from the story.

## 2. Ask before you write

Show the questions that matter, plus your own: roles, empty states, two people at once, what happens after a failure. Keep it to the ones whose answer changes a test.

Never answer them yourself. If the story does not say how long a block lasts, that is a question, not "15 minutes". When the user cannot answer now, put the rule under `waiting`.

## 3. Write the cases

If the user already has test cases, skip to step 4 and check those.

Save a JSON file. Start from the drafted cases, make each one concrete, merge those that repeat, and add the rules marked "needs a case".

```json
{
  "waiting": { "AC6.1": "How is the user told, and what does the message say?" },
  "cases": [
    {
      "id": "TC01",
      "title": "Password of 9 characters is refused",
      "type": "negative",
      "priority": "P1",
      "preconditions": ["A valid reset link is open"],
      "steps": ["Set the new password to \"Mango-tr1\""],
      "expected": "The password is not changed, and the old one still signs in",
      "covers": ["AC3.1"]
    }
  ]
}
```

- `type`: positive, negative, boundary, security or non-functional.
- `covers`: only the rules this case would fail for. Do not list a rule because it is nearby.
- `expected`: something a tester can see. Not "works as expected".
- Test one reason to fail at a time: a password that is too short should have the number it needs.
- Use real values, and count the characters.

## 4. Check

```bash
TOOL check <story.md> <cases.json>
```

Fix every gap, then run it again. For "not in the story", remove the number or turn it into a question. Do not move a rule to `waiting` to get rid of a gap: it is for rules that need an answer from someone.

The check compares numbers and references. It cannot tell whether a case would really catch the bug, so read each case against its rule yourself.

## 5. Hand over

Start with the open questions, then how many rules are covered and which are waiting. Offer files if they are wanted:

```bash
TOOL export <story.md> <cases.json> --out test-design
```

That writes Markdown, Gherkin, and CSV files for TestRail and Xray. Don't post questions or cases to a ticket unless the user asks.
