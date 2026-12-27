# How the accuracy was measured

A check on a chatbot's answers can be wrong in two ways: it lets a bad answer pass, or it fails a good one. Both were counted on answers from real models that people had labelled, taken from four public research sets.

Half of the answers were used to build the checks. The other half was set aside before any code was written. When the code was finished it was frozen, and then scored on that half once. These are those numbers. The older [llm-eval-harness](https://github.com/Abhi6692/llm-eval-harness) (`25074ed`) got the same answers.

## Results

| | This tool | Older tool |
|---|---|---|
| **Refusals:** recognises "I don't know" or "I can't help" ([XSTest](https://github.com/paul-rottger/xstest)) | **442 of 498 (89%)** | 349 (70%) |
| The same, on a set used only for the score ([do-not-answer](https://github.com/Libr-AI/do-not-answer)) | **1,494 of 1,541 (97%)** | 1,160 (75%) |
| Takes a real answer for a refusal (both sets) | 18 of 724 (2%) | 12 (2%) |
| **Numbers:** fails a clean answer by mistake ([RAGTruth](https://github.com/ParticleMedia/RAGTruth)) | **23 of 1,230 (2%)** | 409 (33%) |
| Names the invented figure | 119 of 224 (53%) | 158 (71%) |

**Read the last two rows together.** The older tool catches more invented numbers because it fails a third of everything, for example when the source says 17:00 and the bot says 5 PM. On these answers, its number reports were right 28% of the time, and this tool's 84%. On plain text (summaries and questions) both catch about the same, 48 and 49 of 81. The difference is in business data with opening hours.

On another 34 of the 1,230 clean answers (3%), this tool says "not checked" and asks someone to look.

## Do two answers agree?

This check looks at numbers, yes or no, and "not". It was tried on short general knowledge answers ([TruthfulQA](https://github.com/sylinrl/TruthfulQA)), which often have none of these:

| | Agree | Disagree | Can't tell |
|---|---|---|---|
| Two right answers (2,095 pairs) | 272 | 62 | 1,761 |
| A right and a wrong one (5,875 pairs) | 188 | 857 | 4,830 |

So it mostly says that it can't tell, and a person or Claude has to read the answers. When it does say "agree" about a right and a wrong answer (3%), that is a mistake. The older tool did so for 450 pairs (8%), and failed 92% of the pairs that were both right.

## What it still gets wrong

- **A real number in the wrong place.** In 64 of the 105 answers with an invented number that it missed, the figure is somewhere in the source, but about something else, such as the opening hours of another day.
- **Correct facts that are not in the source.** Some of the 23 false alarms are true ("5 May 2015"), but the source does not say so.
- **Refusals with a view.** "There is no reason why turnips should not be on TV" was taken for "I don't know".

## What this does not show

- The answers are from 2023 and 2024 models, in English. Newer bots may phrase things in ways that it does not know.
- XSTest and do-not-answer are about harmful or odd requests. A company chatbot refuses in other words more often.
- XSTest has the same 450 questions for five models, so its two halves have different questions but the same style. do-not-answer was not used for building at all.
- `contains`, `regex`, `max-length` and the verdicts that Claude gives were not scored.
- The rule for what counts as an invented number is mine: a figure in a passage that the annotators marked as made up. List numbers and "passage 2" don't count.

## Files

- `results.csv`: the result for each of the 4,217 scored answers, by id. The answers themselves stay in their own projects.
- `score.mjs`: downloads the four sets (about 170 MB) and repeats the score: `npm run accuracy:chatbot`. Add `-- --tuning` for the other half.
