# How the accuracy was measured

This measures one part of the tool: reading a limit such as "between 3 and 50 characters" from a sentence. The drafted boundary tests depend on it.

The hard part is a fair answer key. Cloud API descriptions have one built in: next to the sentence a person reads, the same field states its minimum and maximum for machines. So the right answer does not come from me or from an AI.

1. Take each description that mentions exactly the numbers in the field's minimum and maximum.
2. Hide the numbers, ask the tool to read the sentence, and compare.
3. Keep sentences about something else too, to see whether the tool makes up limits.

The rules were written with AWS descriptions, then frozen and scored once on Azure descriptions, which had not been looked at. The Azure mistakes are still in there: `npm run accuracy:limits -- --list` prints them.

| | Sentences with a limit | Right | One side only | Missed | Wrong |
|---|---|---|---|---|---|
| **Azure, the published score** | 158 | **141 (89%)** | 2 | 12 | 3 |
| The older [story-to-tests](https://github.com/Abhi6692/story-to-tests) (`01f86ff`), same sentences | 158 | 45 (28%) | 1 | 112 | 0 |

A first version was scored on 466 AWS sentences it had not seen: 403 right (86%), 39 missed, 24 wrong. Several of those mistakes were real bugs, such as reading "can't be less than 6" as a maximum. They were fixed, so AWS no longer counts as unseen. That is why the Azure score exists.

## What this does not show

- **These are not user stories.** They are reference texts for cloud services. User stories are shorter and less exact, and I know of no public set of them with a trusted answer key.
- **Made-up limits are barely tested on Azure:** only 16 sentences without a limit, none misread. On AWS it was 23 of 338 in the first score and 22 now. Some of those state a real limit that the field itself does not carry, but not all.
- **The sentences were picked by a script.** It keeps those that hold the right number and a word or sign that can point to a limit, and drops numbers written as words, decimals and negative numbers. A limit in very unusual words may not be in the set.
- **Only the numbers are scored,** not the units, and not whether the wording means "at" or "just over" the limit.
- Splitting a criterion into rules, the questions and the coverage check have tests but no accuracy score. While building, I ran them on 78 files with user stories from public repositories to find crashes and misread layouts, and fixed what I saw. That is checking, not measuring.

## Files

- `sentences.csv`: the 174 Azure sentences, to read
- `sentences.json.gz`: those and the 1,410 AWS sentences, used by the script
- `score.mjs`: runs the check, with `npm run accuracy:limits` from the root
- `results.json`: the published result. CI fails when the tool no longer gives it

The sentences come from [azure-rest-api-specs](https://github.com/Azure/azure-rest-api-specs) `699b1cec` (MIT, © Microsoft) and [botocore](https://github.com/boto/botocore) 1.45.8 (Apache 2.0, © Amazon.com). This project is not connected to either company.
