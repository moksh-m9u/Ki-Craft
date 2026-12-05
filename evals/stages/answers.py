"""Stage ``answers``: record the system's answers to the golden set, with everything a grader needs.

For each golden-set question this runs the same path the API runs
(``src/retrieval/generate.py:answer_query_stream``: the search, then the
default Gemini model with up to ``GENERATION_MAX_IMAGES`` figures) and writes
one JSON line to the run's ``answers.jsonl``. The run's search is the live
search, the old MMR search (``evals/shared/mmr_search.py:MMRRetriever``), or
the in-memory hybrid search (``evals/shared/corpus_search.py:HybridRetriever``)
over all or the named datasheets, everything else unchanged. Each line holds:

* the question, its type, expected answer and key facts;
* every retrieved chunk as the prompt labelled it (``C1``...), with its text,
  tables as Markdown, figure paths, and whether it is one of the question's
  relevant chunks;
* the figures sent (``IMG1``... with their files, relative to the repository root);
* the answer, its citations sorted by ``src/retrieval/citations.py`` into
  valid chunks, valid figures and invented labels;
* token counts, latency and any error;
* the corpus it was made on (``corpus``, from ``Corpus.fingerprint``).

Nothing is scored here; the grade stage does that. Lines are appended one
question at a time, so a stopped run resumes. A saved line is kept only
while it still answers the golden set as it is now: a question whose line
holds an error, whose wording has changed since, or whose answer was made on
a different corpus (a corrected or re-embedded chunk) is answered again, and
the file is rewritten without the old line. Calls are paced for Gemini's free
tier (15 requests a minute) and a rate-limited call is retried after a
minute. LangSmith tracing is turned off so evaluation runs do not mix with
real traces.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import asdict
from pathlib import Path

from config.settings import DATABASE_URL, GENERATION_MAX_IMAGES, RETRIEVAL_K
from evals.shared.corpus_search import HybridRetriever, load_corpus
from evals.shared.mmr_search import MMRRetriever
from evals.shared.rate_limit import wait_for_next_call
from evals.stages.results_folder import ROOT, ResultsFolder, record_stage
from src.db.connection import create_db_engine
from src.models.embed import load_embedding_model
from src.models.llm import ChosenModel, LLMProviderError, default_llm
from src.retrieval.citations import find_citations
from src.retrieval.generate import ChunksFound, FiguresChosen, Finished, Token, answer_query_stream
from src.retrieval.prompt import chunk_label
from src.retrieval.search import PostgresRetriever, Retriever
from src.tables import table_to_markdown

RATE_LIMIT_WAIT = 60
ATTEMPTS = 3


def record(question: dict, retriever: Retriever, model: ChosenModel, corpus: str) -> dict:
    """Answer one question through the live path and return its record (``error`` set if it failed)."""
    relevant = set(question["relevant_record_ids"])
    entry = {
        key: question.get(key)
        for key in ["id", "type", "document", "question", "expected_answer", "key_facts", "answer_parts"]
    } | {"corpus": corpus}
    chunks, figures, tokens, usage = [], [], [], None
    started = time.monotonic()
    for event in answer_query_stream(retriever, question["question"], model):
        match event:
            case ChunksFound(chunks=found):
                chunks = found
            case FiguresChosen(figures=chosen):
                figures = chosen
            case Token(text=text):
                tokens.append(text)
            case Finished(usage=final):
                usage = final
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


def run_answers(results: ResultsFolder, golden: list[dict], limit: int | None = None) -> None:
    """Answer every golden-set question without a current answer, appending one JSON line each.

    Args:
        results: The results folder; its search picks the retriever.
        golden: Golden-set questions.
        limit: Stop after this many new answers (None for all).
    """
    os.environ["LANGSMITH_TRACING"] = "false"
    model = default_llm()
    if results.search == "live":
        retriever = PostgresRetriever(create_db_engine(DATABASE_URL), load_embedding_model())
        corpus = load_corpus().fingerprint()
    elif results.search == "mmr":
        retriever = MMRRetriever()
        corpus = load_corpus().fingerprint()
    else:
        retriever = HybridRetriever(named_only=results.search == "hybrid-named")
        corpus = retriever.corpus.fingerprint()
    out = results.path("answers.jsonl")
    done = keep_current(out, golden, corpus)
    questions = [q for q in golden if q["id"] not in done][:limit]
    print(f"answers: model {model.model_id}, corpus {corpus}; {len(done)} current, {len(questions)} to answer.")

    for number, question in enumerate(questions, start=1):
        for attempt in range(1, ATTEMPTS + 1):
            started = time.monotonic()
            try:
                entry = record(question, retriever, model, corpus)
                break
            except LLMProviderError as exc:
                if exc.code == "provider_rate_limited" and attempt < ATTEMPTS:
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
    settings = {"search_type": "hybrid" if results.search == "live" else results.search, "k": RETRIEVAL_K, "max_images": GENERATION_MAX_IMAGES}
    record_stage(results, "answers", corpus=corpus, model=model.model_id, settings=settings, answered=len(questions))
