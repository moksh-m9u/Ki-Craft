# Evaluation

How well the system answers questions about datasheets, measured on a default set of 82 reviewed questions. One command runs it:

```bash
python -m evals.pipeline
```

## Expanded golden set

`dataset/golden_set_expanded.json` is version 2 and contains 100 draft questions across all six PDFs. It has 45 direct lookups (15 each for text, tables and figures), 20 false premises, 20 requests for information absent from the documents, 10 part selection or design questions and 5 off-topic questions.

The evidence records give the PDF page, locator and corresponding export chunk positions. Separate evidence items are all required. When an item lists several positions or figure paths, any one of those alternatives can satisfy it. Off-topic items and the two PDF figures marked as ingestion gaps are excluded from retrieval rates. The answer judge still grades them, and the report records whether an answer identified a known ingestion gap. The exact figure check uses the source file paths recorded in the answer stage.

From the repository root, run up to 10 new Gemini answers per batch:

```bash
.venv/bin/python -m evals.pipeline --dataset evals/dataset/golden_set_expanded.json --limit 10
```

Each selected dataset gets its own results folder and content hash in the run manifest. Rerun the same command to reuse successful answers and continue the batch. The answer stage spaces request starts by at least 4.2 seconds and waits 60 seconds after a rate-limit response before retrying. Gemini applies separate project quotas for requests and tokens, so choose the batch size against the active quotas. Use `--stages retrieval,grade,report` to run retrieval without Gemini. Retrieval can still call the embedding service for new questions.

Review the expanded dataset using the PDFs and local chunk exports:

```bash
PYTHONPATH=. .venv/bin/streamlit run evals/dataset/review.py -- --dataset evals/dataset/golden_set_expanded.json
```

## The pipeline

```
dataset/golden_set.json
        |
        v
stages/retrieval.py  -> results/<model>-<search>/retrieval.jsonl   what search returned (final 5, pool of 20)
stages/answers.py    -> results/<model>-<search>/answers.jsonl     what the model answered, from what it saw
        |
        v
stages/grade.py      -> results/<model>-<search>/grades.jsonl      every score, code and model kept apart
        |                   graders/code/   (rules in code: free, same result every run)
        |                   graders/model/  (LLM judge: only where a rule cannot decide)
        v
stages/report.py     -> results/<model>-<search>/report.md         one table per grader, compared with a baseline
```

A **configuration** is the answer model plus a search (`live`, the API's hybrid search; `mmr`, the live search before it, kept only here in `shared/mmr_search.py`; or the in-memory `hybrid` / `hybrid-named`). Its latest results live in `results/<model>-<search>/`, and a live configuration names the live search type (`gemini-3.5-flash-lite-live-hybrid`). Each stage updates the folder in place and reuses what is still current, so a rerun pays only for what changed. `manifest.json` records, per stage, when it ran, the commit, the golden set's version and the corpus fingerprint.

## Who judges what

| Judge | Checks | Where |
|---|---|---|
| **human** | the golden set itself: question, expected answer, key facts, relevant chunks | `dataset/` (reviewed on `dataset/review.py`) |
| **code** | retrieval hit in the final 5 and the pool, MRR, own document; evidence given to the model; key facts stated; figure reached the model | `graders/code/` |
| **model** | does the answer agree with the reference (correct, partial, incorrect) | `graders/model/answer_judge.py` |

The model judge can be wrong, so the grade stage compares it with the key-fact check wherever that check is decisive, and the report lists every disagreement for a person to read.

## Commands

```bash
python -m evals.pipeline                                   # all four stages, live search
python -m evals.pipeline --stages retrieval,grade,report   # retrieval only: no Gemini calls
python -m evals.pipeline --search hybrid-named --stages grade,report --baseline gemini-3.5-flash-lite-live-mmr
python -m evals.pipeline --search mmr --stages grade,report              # the old MMR results
```

## Outside the pipeline

- `experiments/`: the studies behind design decisions. `compare_retrieval.py` compared search methods and query variants and chose hybrid search; `select_parts.py` is the spec-card prototype for the selection questions. Their inputs and results are saved beside them.
- `shared/`: code the pipeline and the experiments both use: `searches.py`, which opens each of the pipeline's searches (`live`, `mmr`, `hybrid`, `hybrid-named`) with its corpus; `mmr_search.py`, the old MMR search; `corpus_search.py`, the in-memory search (embedding, BM25 and hybrid rankings over every stored chunk) that `compare_retrieval.py` measured and the pipeline's hybrid searches answer with; the paired bootstrap interval; Gemini free-tier pacing.
- `cache/`: question embeddings, not committed.

To benchmark the expanded set's original questions, rewrites, HyDE and summary HyDE, run the local query experiment from the repository root:

```bash
HF_HUB_OFFLINE=1 .venv/bin/python -m evals.experiments.compare_expanded_queries
```

The command uses the cached ingestion model for query generation and writes `query-variants.json` and `retrieval-comparison.json` under `results/v2-query-variants/`. It reuses V1's in-memory search methods and adds the expanded set's evidence labels. The results include paired changes against the original question, case-level scores, and the final hybrid chunks for each variant. This experiment measures retrieval.

The website's evaluation page is built from `results/` and `experiments/` by `publish_site_data.py` (`python -m evals.publish_site_data`). Findings are in `docs/TRADEOFFS.md`, section 14.
