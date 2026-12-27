# How the accuracy was measured

Two questions matter: how many bugs does it miss, and how often does it blame an API that is fine?

**Missed bugs.** Take a working public sample API and put a proxy in front of it that breaks exactly one thing: a limit that is no longer checked, a crash when a field is missing, a field that disappears from the answer, a login that is not needed. There are 13 kinds. Run the tool, see whether it reports that fault on that operation, then plant the next one. The older [api-test-agent](https://github.com/Abhi6692/api-test-agent) (`e8c6f03`) faced the same planted bugs.

**False alarms.** Run the tool on the same APIs with nothing planted, and check each reported bug against the logs, the source code or a repeated request.

## Results

I did this in three rounds. Before each one the code was frozen, and the tool had never been run on those APIs. After rounds one and two I fixed what went wrong, which is why the next round needed new APIs. Round three is the version in this repo.

| | APIs | Operations | Planted bugs found | Older tool | Bugs reported on the unbroken APIs | Of those, wrong |
|---|---|---|---|---|---|---|
| Round 1 | 41 | 143 | 299 of 355 (84%) | 219 (62%) | 40 | 0 |
| Round 2 | 14 | 79 | 166 of 253 (66%) | 91 (36%) | 46 | 19 |
| **Round 3, this version** | 9 | 56 | **157 of 199 (79%)** | 81 (41%) | 5 | 1 |

After the fixes, the version in this repo finds 183 of the same 253 bugs from round 2 (72%). Those APIs are no longer new to it, so that is not a score.

`npm run accuracy:api` plants 46 bugs in the demo API in this repo. It finds all of them, and so does the older tool: that API was the older tool's own demo, so the result says little. It runs in CI to catch mistakes in later changes.

## What went wrong

- **Round 2, 19 false alarms.** 16 came from sending a made-up value in an optional `X-Fields` header, which filters the answer. Two times the tool itself had created the "unknown" id with a PUT. Once it said an API had stopped when only the connection had closed. All three are fixed.
- **Round 3, one false alarm, still there.** An API refused a username of 20 characters because that name was already taken. The tool blamed the length.
- **Round 3, 42 misses.** 35 are in two APIs. One needs the id of a category that exists, inside the body, and the tool made one up. In the other, usernames must be unique and `/user/{id}` belongs to a list called `/users`, so the tool often had no user to test with. Six of the other seven are on an operation that always crashes, so nothing planted behind it can be seen.

## What this does not show

- **These are small sample apps,** most of them in Python. A real API has more rules, more logins and more connected data. Expect lower numbers.
- **Planted bugs are simple.** Real ones hide in business rules, which this tool does not test.
- **At most two bugs of each kind for each API in round 1, four in rounds 2 and 3,** picked at random.
- **The false alarms were judged by an AI assistant (Claude),** not by independent reviewers. "Right" means that the API really does break its own spec. In one app, three pages are public on purpose and the spec wrongly marks them as private. Those count as right.
- **A setup problem changed some runs.** One round 1 API was left out because its database was never created. In round 2, the tool renamed the test account in one app, which locked later runs out, so that app was run again with the account restored each time (from 2 to 16 of 26). The tool now leaves the account behind the login alone, unless you add `--throwaway`. Another app ran out of time and was run again. In round 3, two apps were started without a working database and were run again. The frozen tool was the same each time.
- The older tool can only send a login in the `Authorization` header. Where an API wants another header, it ran without a login.

## Files

- `planted.csv`: all 807 planted bugs, and which tool found them
- `apis.csv`: every API with its project and commit
- `plant.mjs`: the proxy that plants the bugs
- `score.mjs`: runs the check on the demo API, or on a **test copy** of your own:

```bash
node packages/api-tester/accuracy/score.mjs openapi.yaml --url http://localhost:3000 --auth "Bearer <token>" --each 2
```

It changes and deletes data, so never point it at an API that matters.
