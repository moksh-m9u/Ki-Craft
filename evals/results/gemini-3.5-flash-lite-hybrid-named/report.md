# Evaluation run gemini-3.5-flash-lite-hybrid-named

| stage | ran at | commit | corpus |
|---|---|---|---|
| grade | 2026-12-03T11:15:50+00:00 | 81e9d5b-dirty | - |
| report | 2026-12-03T11:15:50+00:00 | 81e9d5b-dirty | - |

Golden set version 3783d29ead1374e4: 82 questions, 82 reviewed by the owner [human].

## Answers

| group | n | evidence given [code] | all key facts [code] | correct [model] | partial [model] | incorrect [model] |
|---|---|---|---|---|---|---|
| all | 82 | 87% | 74% | 79% | 5% | 16% |
| text | 27 | 93% | 74% | 81% | 7% | 11% |
| table | 22 | 100% | 91% | 91% | 0% | 9% |
| figure | 14 | 93% | 64% | 50% | 7% | 43% |
| not_stated | 13 | 69% | - | 100% | 0% | 0% |
| selection | 6 | 33% | 33% | 50% | 17% | 33% |

Judge (mlx-community/Qwen3.5-4B-MLX-4bit) against the key-fact check, where the check is decisive: agrees on 52 of 57. Read each disagreement to tell which one is wrong:
- lm317-04: judged incorrect, key facts 100%. The answer incorrectly calculates the output voltage by adding VCC and VEE to the diode drop, whereas the reference correctly states the output starts at 1.9 V by summing the uncharged capacitor voltage (0 V), the base-emitter voltage (0.65 V), and the Zener voltage (1.25 V).
- lm317-07: judged incorrect, key facts 100%. The answer incorrectly assigns the 41.0 °C/W value to the 3-pin SOT-223 variant, whereas the reference answer and standard datasheet conventions indicate this value belongs to the TO-263 package.
- lm317-13: judged partial, key facts 100%. The answer correctly identifies the 1 square inch and 32 C/W values but fails to include the specific 'almost no copper' condition mentioned in the reference answer.
- tlv1117-09: judged incorrect, key facts 100%. The answer incorrectly identifies the 3-pin package as having 4 pins and misidentifies the SOT-223 package as 4-pin, contradicting the reference which specifies 3-pin and SOT-223 (3-pin) packages.
- an699-06: judged partial, key facts 0%. The answer correctly identifies the high output impedance issue but fails to include the specific numerical example (1.59 kohm) required by the key facts.

Figure questions whose relevant chunk was found: 13; its figure reached the model in 11 [code] (not in tlv1117-09, lm555-09).

## Against gemini-3.5-flash-lite-live-mmr

| metric | n | this run | baseline | gain [95% interval] |
|---|---|---|---|---|
| evidence given [code] | 82 | 87% | 63% | +23.2% [+13.4%, +32.9%] |
| all key facts [code] | 69 | 74% | 55% | +18.8% [+8.7%, +29.0%] |
| correct [model] | 82 | 79% | 62% | +17.1% [+6.1%, +28.0%] |

