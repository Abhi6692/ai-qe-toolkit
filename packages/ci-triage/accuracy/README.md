# How the accuracy was measured

Each case is one failed test run with a cause that is known for sure, because it was broken on purpose.

1. Take an open-source project whose tests pass.
2. Break one thing: a line of the app, a line of a test, or something in the environment.
3. Edit a few unrelated app and test files too, so that the change always touches both.
4. Run the project's own tests and keep the JUnit report and the diff.

The rules were written with 125 cases from six projects. They were then frozen and scored once on 206 cases from eight other projects. Nothing was adjusted after that score, so the mistakes are still in there: `npm run accuracy -- --list` prints them.

| Used for | Projects |
|---|---|
| Writing the rules | ufo `f06c800`, dayjs `5dbb6d8`, itsdangerous `672971d`, python-slugify `1993bc3`, commons-csv `2596fde`, a repaired copy of the demo shop in this repo |
| The score | express `43fca52`, axios `3361181`, path-to-regexp `fa86f57`, flask `49943b5`, tinydb `378f4af`, pyjwt `6908581`, commons-cli `e81a871`, [TodoMVC](https://github.com/tastejs/todomvc) React `ff43b02` with [Playwright's example tests](https://github.com/microsoft/playwright/tree/main/examples/todomvc) `e37c015` |

TodoMVC was changed slightly so that Playwright's tests run against it. The reports quote short pieces of these projects, which belong to their authors under the MIT, BSD and Apache 2.0 licences.

## What this does not show

- **Real changes are messier.** Every case has exactly one cause, and the unrelated edits are harmless lines at the end of files. In a real pull request the edits sit close together. Expect lower numbers, above all with `--base`.
- **Both sets were broken in the same ways,** such as a flipped condition, a wrong expected value or a missing package. Only the projects are different.
- **Few environment cases:** 14. Many environment faults stop the tests before there is a report, so there is nothing to read.
- **Reports are shortened** to 40 failures each, and to 5,000 characters per failure.
- No Cypress, Selenium or TestNG project was tested, and nothing with a database.

## Files

- `cases.csv`: every case and exactly what was broken
- `cases.json.gz`: the reports and diffs
- `score.mjs`: runs the tool on them, with `npm run accuracy` from the root
- `results.json`: the published result. CI fails when the tool no longer gives it
