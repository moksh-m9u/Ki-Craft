"""Record the live system's answers to the golden set, with everything a judge needs to score them.

For each golden-set question this runs the same path the API runs
(``src/retrieval/generate.py:answer_query_stream``: the live search, then the
default Gemini model with up to ``GENERATION_MAX_IMAGES`` figures) and writes
one JSON line holding the items below. ``--search hybrid`` or
``--search hybrid-named`` swaps the live search for the evaluation-only
hybrid search (``corpus_search.py:HybridRetriever``), everything else
unchanged, so answers from the two searches can be compared. Each line holds:

* the question, its type, expected answer and key facts;
* every retrieved chunk as the prompt labelled it (``C1``...), with its text,
  tables as Markdown, figure paths, and whether it is one of the question's
  relevant chunks;
* the figures sent (``IMG1``... with their files, relative to the repository root);
* the answer, its citations sorted by ``src/retrieval/citations.py`` into
  valid chunks, valid figures and invented labels;
* token counts, latency and any error.

Each line also records the corpus it was made on (``corpus``, from
``corpus_search.py:Corpus.fingerprint``). The file is what
``evals/grade_answers.py`` grades. Lines are appended one question at a time,
so a stopped run resumes. A saved line is kept only while it still answers
the golden set as it is now: a question whose line holds an error, whose
wording has changed since, or whose answer was made on a different corpus
(a corrected or re-embedded chunk) is answered again, and the file is
rewritten without the old line. The file therefore always holds one current
answer per question. Calls are paced for Gemini's free tier (15 requests a
minute) and a rate-limited call is retried after a minute. LangSmith tracing
is turned off so evaluation runs do not mix with real traces.

Usage:
    python -m evals.record_answers
    python -m evals.record_answers --limit 3
    python -m evals.record_answers --search hybrid-named
"""

from __future__ import annotations

import argparse
import json
import os
import time
from dataclasses import asdict
from pathlib import Path

from config.settings import DATABASE_URL, RETRIEVAL_FETCH_K, RETRIEVAL_K, RETRIEVAL_SEARCH_TYPE
from evals.corpus_search import HybridRetriever, load_corpus
from evals.rate_limit import wait_for_next_call
from evals.scoring import GOLDEN_SET, score_question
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


def record(question: dict, retriever: PostgresRetriever, model, corpus: str) -> dict:
    """Answer one question through the live path and return its record (``error`` set if it failed)."""
    relevant = set(question["relevant_record_ids"])
    entry = {
        key: question.get(key)
        for key in ["id", "type", "document", "question", "expected_answer", "key_facts", "answer_parts"]
    } | {"corpus": corpus}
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


def still_current(line: dict, question: dict, corpus: str) -> bool:
    """Whether a saved line still answers ``question`` as the golden set and the corpus are now."""
    return not line.get("error") and line.get("question") == question["question"] and line.get("corpus") == corpus


def keep_current(out: Path, questions: list[dict], corpus: str) -> set[str]:
    """Rewrite ``out`` with only its current lines (``still_current``), in golden-set order; return their ids.

    When a question has several lines, the last one counts.
    """
    if not out.exists():
        return set()
    lines = {line["id"]: line for line in map(json.loads, filter(None, out.read_text().splitlines()))}
    kept = [lines[q["id"]] for q in questions if q["id"] in lines and still_current(lines[q["id"]], q, corpus)]
    out.write_text("".join(json.dumps(line, ensure_ascii=False) + "\n" for line in kept))
    dropped = len(lines) - len(kept)
    if dropped:
        print(f"Dropped {dropped} saved answers that errored, answer older wording, or were made on another corpus.")
    return {line["id"] for line in kept}


def main() -> None:
    """Answer every golden-set question without a current answer, appending one JSON line each."""
    parser = argparse.ArgumentParser(description="Record the live system's answers to the golden set.")
    parser.add_argument("--limit", type=int, help="stop after this many new questions")
    parser.add_argument(
        "--search", choices=["live", "hybrid", "hybrid-named"], default="live",
        help="the live search (RETRIEVAL_SEARCH_TYPE), or hybrid search over all or the named datasheets",
    )
    args = parser.parse_args()
    os.environ["LANGSMITH_TRACING"] = "false"

    model = default_llm()
    search = RETRIEVAL_SEARCH_TYPE if args.search == "live" else args.search
    out = RESULTS_DIR / f"answers-{model.model_id}-{search}.jsonl"
    RESULTS_DIR.mkdir(exist_ok=True)
    if args.search == "live":
        retriever = PostgresRetriever(create_db_engine(DATABASE_URL), load_embedding_model())
        corpus = load_corpus().fingerprint()
    else:
        retriever = HybridRetriever(named_only=args.search == "hybrid-named")
        corpus = retriever.corpus.fingerprint()
    golden = json.loads(GOLDEN_SET.read_text())["questions"]
    done = keep_current(out, golden, corpus)
    questions = [q for q in golden if q["id"] not in done]
    if args.limit:
        questions = questions[: args.limit]
    settings = f"{RETRIEVAL_K} of {RETRIEVAL_FETCH_K}" if args.search == "live" else "top 5"
    print(f"Search: {search}, {settings}. Model: {model.model_id}. Corpus: {corpus}.")
    print(f"{len(done)} already recorded; {len(questions)} to go. Writing {out}.")

    for number, question in enumerate(questions, start=1):
        for attempt in range(1, ATTEMPTS + 1):
            started = time.monotonic()
            try:
                entry = record(question, retriever, model, corpus)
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
        wait_for_next_call(started)


if __name__ == "__main__":
    main()
