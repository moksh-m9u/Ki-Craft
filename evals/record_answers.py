"""Record the live system's answers to the golden set, with everything a judge needs to score them.

For each golden-set question this runs the same path the API runs
(``src/retrieval/generate.py:answer_query_stream``: the live search, then the
default Gemini model with up to ``GENERATION_MAX_IMAGES`` figures) and writes
one JSON line holding:

* the question, its type, expected answer and key facts;
* every retrieved chunk as the prompt labelled it (``C1``...), with its text,
  tables as Markdown, figure paths, and whether it is one of the question's
  relevant chunks;
* the figures sent (``IMG1``... with their files, relative to the repository root);
* the answer, its citations sorted by ``src/retrieval/citations.py`` into
  valid chunks, valid figures and invented labels;
* token counts, latency and any error.

The file is what ``evals/judge_answers.py`` scores. Lines are appended one
question at a time and finished questions are skipped on the next run, so a
stopped run resumes. Calls are paced for Gemini's free tier (15 requests a
minute) and a rate-limited call is retried after a minute. LangSmith tracing
is turned off so evaluation runs do not mix with real traces.

Usage:
    python -m evals.record_answers
    python -m evals.record_answers --limit 3
"""

from __future__ import annotations

import argparse
import json
import os
import time
from dataclasses import asdict
from pathlib import Path

from config.settings import DATABASE_URL, RETRIEVAL_FETCH_K, RETRIEVAL_K, RETRIEVAL_SEARCH_TYPE
from evals.compare_retrieval import SECONDS_PER_CALL
from evals.score_retrieval import GOLDEN_SET, score_question
from src.db.connection import create_db_engine
from src.embed import load_embedding_model
from src.llm import LLMProviderError, default_llm
from src.retrieval.citations import find_citations
from src.retrieval.generate import answer_query_stream
from src.retrieval.prompt import chunk_label
from src.retrieval.search import PostgresRetriever
from src.tables import table_to_markdown

ROOT = Path(__file__).resolve().parent.parent
RESULTS_DIR = Path(__file__).with_name("results")
RATE_LIMIT_WAIT = 60
ATTEMPTS = 3


def record(question: dict, retriever: PostgresRetriever, model) -> dict:
    """Answer one question through the live path and return its record (``error`` set if it failed)."""
    relevant = set(question["relevant_record_ids"])
    entry = {
        key: question.get(key)
        for key in ["id", "type", "document", "question", "expected_answer", "key_facts", "answer_parts"]
    }
    chunks, figures, tokens, usage = [], [], [], None
    started = time.monotonic()
    for kind, value in answer_query_stream(retriever, question["question"], model):
        if kind == "chunks":
            chunks = value
        elif kind == "figures":
            figures = value
        elif kind == "token":
            tokens.append(value)
        elif kind == "usage":
            usage = value
    answer = "".join(tokens)
    citations = find_citations(answer, len(chunks), [figure.label for figure in figures])
    entry.update(
        chunks=[
            {
                "label": chunk_label(number),
                "record_id": chunk.record_id,
                "source": chunk.source,
                "chunk_id": chunk.chunk_id,
                "relevant": chunk.record_id in relevant,
                "summary": chunk.summary,
                "raw_text": chunk.raw_text,
                "tables": [table_to_markdown(table) for table in chunk.tables_html],
                "image_paths": chunk.image_paths,
            }
            for number, chunk in enumerate(chunks, start=1)
        ],
        figures=[
            {"label": f.label, "chunk": chunk_label(f.chunk_number), "path": str(Path(f.path).resolve().relative_to(ROOT))} for f in figures
        ],
        retrieval_hit=score_question(question, [(c.record_id, c.source) for c in chunks], []).final_hit,
        answer=answer,
        citations={
            "chunks": [chunk_label(number) for number in citations.chunks],
            "figures": citations.figures,
            "unknown": citations.unknown,
        },
        usage=asdict(usage) if usage else None,
        seconds=round(time.monotonic() - started, 2),
        error=None,
    )
    return entry


def main() -> None:
    """Answer every golden-set question not yet recorded, appending one JSON line each."""
    parser = argparse.ArgumentParser(description="Record the live system's answers to the golden set.")
    parser.add_argument("--limit", type=int, help="stop after this many new questions")
    args = parser.parse_args()
    os.environ["LANGSMITH_TRACING"] = "false"

    model = default_llm()
    out = RESULTS_DIR / f"answers-{model.model_id}-{RETRIEVAL_SEARCH_TYPE}.jsonl"
    RESULTS_DIR.mkdir(exist_ok=True)
    done = {json.loads(line)["id"] for line in out.read_text().splitlines() if line} if out.exists() else set()
    retriever = PostgresRetriever(create_db_engine(DATABASE_URL), load_embedding_model())
    questions = [q for q in json.loads(GOLDEN_SET.read_text())["questions"] if q["id"] not in done]
    if args.limit:
        questions = questions[: args.limit]
    print(f"Search: {RETRIEVAL_SEARCH_TYPE}, {RETRIEVAL_K} of {RETRIEVAL_FETCH_K}. Model: {model.model_id}.")
    print(f"{len(done)} already recorded; {len(questions)} to go. Writing {out}.")

    for number, question in enumerate(questions, start=1):
        for attempt in range(1, ATTEMPTS + 1):
            started = time.monotonic()
            try:
                entry = record(question, retriever, model)
                break
            except LLMProviderError as exc:
                limited = "429" in str(exc) or "RESOURCE_EXHAUSTED" in str(exc)
                if limited and attempt < ATTEMPTS:
                    print(f"  {question['id']}: rate limited, waiting {RATE_LIMIT_WAIT} s")
                    time.sleep(RATE_LIMIT_WAIT)
                    continue
                entry = {"id": question["id"], "question": question["question"], "error": str(exc)[:500]}
                break
        with out.open("a") as file:
            file.write(json.dumps(entry, ensure_ascii=False) + "\n")
        status = "ERROR" if entry.get("error") else f"{len(entry['answer'])} chars, cites {entry['citations']['chunks'] + entry['citations']['figures']}"
        print(f"[{number}/{len(questions)}] {question['id']}: {status}")
        time.sleep(max(0.0, SECONDS_PER_CALL - (time.monotonic() - started)))


if __name__ == "__main__":
    main()
