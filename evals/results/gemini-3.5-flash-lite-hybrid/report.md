# Evaluation run gemini-3.5-flash-lite-hybrid

| stage | ran at | commit | corpus |
|---|---|---|---|
| grade | 2026-12-03T11:15:50+00:00 | 81e9d5b-dirty | - |
| report | 2026-12-03T11:15:50+00:00 | 81e9d5b-dirty | - |

Golden set version 3783d29ead1374e4: 82 questions, 82 reviewed by the owner [human].

## Answers

| group | n | evidence given [code] | all key facts [code] | correct [model] | partial [model] | incorrect [model] |
|---|---|---|---|---|---|---|
| all | 82 | 85% | 77% | 79% | 0% | 21% |
| text | 27 | 93% | 81% | 93% | 0% | 7% |
| table | 22 | 100% | 95% | 91% | 0% | 9% |
| figure | 14 | 86% | 57% | 43% | 0% | 57% |
| not_stated | 13 | 77% | - | 92% | 0% | 8% |
| selection | 6 | 17% | 33% | 33% | 0% | 67% |

Judge (mlx-community/Qwen3.5-4B-MLX-4bit) against the key-fact check, where the check is decisive: agrees on 55 of 59. Read each disagreement to tell which one is wrong:
- lm317-07: judged incorrect, key facts 100%. The answer incorrectly assigns the 41.0 °C/W value to the TO-263 package, whereas the reference answer and the document indicate this value belongs to the SOT-223 (3-pin) variant.
- lm317-09: judged incorrect, key facts 100%. The answer incorrectly states that the datasheet does not provide the specific ripple rejection values, whereas the reference answer explicitly lists 66 dB minimum and 80 dB typical for the specified conditions.
- lm317-12: judged incorrect, key facts 100%. The answer incorrectly states the reference voltage is stable with minor deviation, whereas the reference answer explicitly describes a peak at 25°C followed by a decrease at higher temperatures.
- ne555-09: judged incorrect, key facts 100%. The answer incorrectly claims the documents do not state the resulting frequency and duty cycle values, whereas the reference answer explicitly provides these calculated results (870 Hz and 73% duty cycle) based on the given component values.

Figure questions whose relevant chunk was found: 12; its figure reached the model in 11 [code] (not in lm555-09).

## Against gemini-3.5-flash-lite-live-mmr

| metric | n | this run | baseline | gain [95% interval] |
|---|---|---|---|---|
| evidence given [code] | 82 | 85% | 63% | +22.0% [+12.2%, +32.9%] |
| all key facts [code] | 69 | 77% | 55% | +21.7% [+10.1%, +33.3%] |
| correct [model] | 82 | 79% | 62% | +17.1% [+7.3%, +26.8%] |

