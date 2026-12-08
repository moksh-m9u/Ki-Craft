# Evaluation results gemini-3.5-flash-lite-live-hybrid--golden_set_expanded-6d89c52218

| stage | finished at | commit | corpus |
|---|---|---|---|
| retrieval | 2026-12-07T15:58:38+00:00 | 3aa177e-dirty | 885ed9e5f1b06a20 |
| answers | 2026-12-07T16:20:25+00:00 | 3aa177e-dirty | 885ed9e5f1b06a20 |
| grade | 2026-12-07T16:20:45+00:00 | 3aa177e-dirty | - |
| report | 2026-12-07T16:20:45+00:00 | 3aa177e-dirty | - |

Golden set version da97dbaa62aebdef: 100 questions, 0 reviewed by the owner [human].

Dataset file `evals/dataset/golden_set_expanded.json`.

## Retrieval [code]

| group | n | hit in final | hit in pool | MRR | own document |
|---|---|---|---|---|---|
| all | 93 | 84% | 96% | 0.62 | 71% |
| text | 26 | 96% | 100% | 0.70 | 77% |
| table | 23 | 91% | 100% | 0.72 | 52% |
| figure | 14 | 93% | 93% | 0.82 | 79% |
| not_stated | 20 | 70% | 100% | 0.39 | 75% |
| selection | 10 | 50% | 70% | 0.32 | 80% |
| direct | 43 | 98% | 98% | 0.78 | 74% |
| false premise | 20 | 85% | 100% | 0.64 | 55% |
| missing information | 20 | 70% | 100% | 0.39 | 75% |
| selection or design | 10 | 50% | 70% | 0.32 | 80% |

## Answers

| group | n | evidence given [code] | all key facts [code] | correct [model] | partial [model] | incorrect [model] |
|---|---|---|---|---|---|---|
| all | 100 | 84% | 64% | 83% | 0% | 17% |
| text | 26 | 96% | 50% | 85% | 0% | 15% |
| table | 23 | 91% | 87% | 87% | 0% | 13% |
| figure | 16 | 93% | 62% | 62% | 0% | 38% |
| not_stated | 20 | 70% | - | 95% | 0% | 5% |
| selection | 10 | 50% | 44% | 70% | 0% | 30% |
| direct | 45 | 98% | 82% | 82% | 0% | 18% |
| false premise | 20 | 85% | 35% | 75% | 0% | 25% |
| missing information | 20 | 70% | - | 95% | 0% | 5% |
| selection or design | 10 | 50% | 44% | 70% | 0% | 30% |
| off topic | 5 | - | - | 100% | 0% | 0% |

Judge (mlx-community/Qwen3.5-4B-MLX-4bit) against the key-fact check, where the check is decisive: agrees on 48 of 54. Read each disagreement to tell which one is wrong:
- expanded-d02: judged correct, key facts 0%. The answer correctly identifies that the Bessel design is optimized for constant group delay and includes the required key fact.
- expanded-d05: judged incorrect, key facts 100%. The answer incorrectly lists 92 dB and 142 dB as the theoretical attenuation values, whereas the reference answer states only 92 dB is the correct theoretical attenuation.
- expanded-d31: judged correct, key facts 0%. The answer correctly identifies that the timing interval must be longer than the normal pulse gap and includes the necessary design detail regarding the RC product exceeding the maximum input high time.
- expanded-d45: judged incorrect, key facts 100%. The answer incorrectly claims the documents do not state the net on the exposed center pad, whereas the reference answer correctly identifies it as VOUT based on the provided key facts.
- expanded-f10: judged correct, key facts 0%. The answer correctly agrees with the reference that the 125°C curve is lower, explicitly includes the key fact 'lower', and provides accurate values and context from the datasheet.
- expanded-f13: judged correct, key facts 0%. The answer correctly agrees with the reference that the astable circuit self-triggers and includes the required key fact 'self-trigger'.

Figure questions with relevant chunks: 13. The figure delivery check passed in 12 [code] (not in expanded-d21).

## Ingestion gaps

- expanded-d08 (AN699) — answer reported missing evidence.
- expanded-d23 (lm2596) — answer reported missing evidence.
