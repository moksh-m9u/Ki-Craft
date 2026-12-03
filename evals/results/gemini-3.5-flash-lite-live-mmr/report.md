# Evaluation run gemini-3.5-flash-lite-live-mmr

| stage | ran at | commit | corpus |
|---|---|---|---|
| grade | 2026-12-03T11:15:50+00:00 | 81e9d5b-dirty | - |
| report | 2026-12-03T11:15:50+00:00 | 81e9d5b-dirty | - |

Golden set version 3783d29ead1374e4: 82 questions, 82 reviewed by the owner [human].

## Answers

| group | n | evidence given [code] | all key facts [code] | correct [model] | partial [model] | incorrect [model] |
|---|---|---|---|---|---|---|
| all | 82 | 63% | 55% | 62% | 2% | 35% |
| text | 27 | 81% | 63% | 74% | 0% | 26% |
| table | 22 | 64% | 64% | 55% | 5% | 41% |
| figure | 14 | 71% | 50% | 50% | 0% | 50% |
| not_stated | 13 | 38% | - | 92% | 0% | 8% |
| selection | 6 | 17% | 0% | 0% | 17% | 83% |

Judge (mlx-community/Qwen3.5-4B-MLX-4bit) against the key-fact check, where the check is decisive: agrees on 45 of 51. Read each disagreement to tell which one is wrong:
- lm317-04: judged incorrect, key facts 100%. The answer incorrectly sums the voltages by adding VCC (0 V) to VBE (0.65 V) and 1.25 V, whereas the reference answer correctly calculates the output voltage as the sum of VBE (0.65 V) and 1.25 V, resulting in 1.9 V.
- lm317-07: judged incorrect, key facts 100%. The answer incorrectly claims the TO-263 thermal resistance value is missing from the documents, whereas the reference answer explicitly states it is 41.0 C/W.
- tlv1117-07: judged incorrect, key facts 100%. The answer incorrectly lists the quiescent current values for the fixed output chip as 5 mA to 10/15 mA, which are actually the output current ranges, whereas the reference answer correctly identifies the quiescent current for the new chip as 65 uA to 110 uA.
- tlv1117-09: judged incorrect, key facts 100%. The answer incorrectly identifies the 4-pin SOT-223 package as having 4 pins, whereas the reference answer and the question specify that the SOT-223 package is 3-pin.
- lm555-02: judged incorrect, key facts 100%. The answer uses incorrect variable names (R_g, R_p) and a different formula for the charge time (t1) compared to the reference, which defines the charge time as 0.693(RA + RB)C.
- an699-06: judged correct, key facts 0%. The answer correctly identifies the high output impedance as the reason for the single-pole limitation and includes the required key fact of 1.59 kΩ.

Figure questions whose relevant chunk was found: 9; its figure reached the model in 9 [code].

