"""Build the evaluation page's data from the saved evaluation results.

Writes ``src/features/evaluation/evaluation-data.json``, which
``src/features/evaluation/`` imports: the golden set's size, every retrieval
strategy's hit rates, the worked example of hybrid search with its query
variants, the recorded answer runs and their grades, and the part selector's
decisions. The site never reads ``evals/`` itself; this snapshot is its copy.

It reads only files the evaluation scripts saved, so it makes no database or
model call. Run it from the repository root with the project's virtual
environment after an evaluation run, and commit the result:
``python frontend/tools/build_evaluation_data.py``. It reuses the evaluation
code (``evals.stats``, ``evals.select_parts``) so its numbers are computed the
same way.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from evals.corpus_search import mentioned_documents  # noqa: E402
from evals.scoring import GOLDEN_SET  # noqa: E402
from evals.select_parts import PART_DOCUMENTS, choose, chosen_parts, is_right  # noqa: E402
from evals.stats import paired_difference  # noqa: E402

RESULTS = ROOT / "evals" / "results"
OUT = ROOT / "frontend" / "src" / "features" / "evaluation" / "evaluation-data.json"
MODEL = "gemini-3.5-flash-lite"
# The recorded answer runs, baseline first, with the names the page shows.
RUNS = {"mmr": "MMR (old live search)", "hybrid": "Hybrid", "hybrid-named": "Hybrid, named datasheets"}
# Strategies the page compares with the live search, with paired intervals.
HIGHLIGHTS = [
    ("hybrid", "question"), ("hybrid, named docs", "question"), ("hybrid, chosen docs", "question"),
    ("hybrid", "q + hyde"), ("keyword", "question"), ("similarity", "question"),
]
LIVE = ("mmr 0.5 (live)", "question")
# The selection question the page walks through.
SELECTION_EXAMPLE = "selection-02"


def lines(path: Path) -> dict[str, dict]:
    """A JSON-lines file as ``{id: line}``."""
    return {row["id"]: row for row in map(json.loads, filter(None, path.read_text().splitlines()))}


def interval(base: list[int], other: list[int]) -> dict[str, float]:
    """The paired gain of ``other`` over ``base`` with its 95% interval, in points."""
    difference, low, high = paired_difference([bool(x) for x in base], [bool(x) for x in other])
    return {"diff": round(difference * 100, 1), "low": round(low * 100, 1), "high": round(high * 100, 1)}


def retrieval() -> dict:
    """Every strategy's hit rates, and the highlighted ones against the live search, on all and held-out questions."""
    data = json.loads((RESULTS / "retrieval-comparison.json").read_text())
    held_out = json.loads((RESULTS / "retrieval-comparison-held-out.json").read_text())

    def find(rows: list[dict], key: tuple[str, str]) -> dict:
        return next(row for row in rows if (row["method"], row["variant"]) == key)

    def against_live(rows: list[dict]) -> list[dict]:
        live = find(rows, LIVE)["hits"]
        return [{"method": m, "variant": v} | interval(live, find(rows, (m, v))["hits"]) for m, v in HIGHLIGHTS]

    return {
        "final_k": data["final_k"],
        "rows": [
            {
                "method": row["method"], "variant": row["variant"], "all": round(row["final_hit"] * 100),
                "by_type": {kind: round(share * 100) for kind, share in row["by_type"].items()},
                "mrr": round(row["mrr"], 2),
            }
            for row in data["rows"]
        ],
        "against_live": against_live(data["rows"]),
        "held_out": {"questions": len(held_out["question_ids"]), "against_live": against_live(held_out["rows"])},
        "example": data["example"],
    }


def answers(golden: dict[str, dict], example_id: str) -> dict:
    """Each recorded run: retrieval, grades overall and per type, key facts, cost, and figures; plus one question's answers."""
    graded = {run: lines(RESULTS / f"graded-{MODEL}-{run}.jsonl") for run in RUNS}
    recorded = {run: lines(RESULTS / f"answers-{MODEL}-{run}.jsonl") for run in RUNS}
    ids = sorted(set.intersection(*(set(rows) for rows in graded.values())))
    base = [graded["mmr"][i]["grade"] == "correct" for i in ids]
    runs = []
    for run, label in RUNS.items():
        rows = [graded[run][i] for i in ids]
        correct = [row["grade"] == "correct" for row in rows]
        facts = [row["key_facts_found"] for row in rows if row["key_facts_found"] is not None]
        decisive = [row["agrees"] for row in rows if row["agrees"] is not None]
        types = sorted({row["type"] for row in rows})
        sent = [row for row in rows if row.get("figure_sent") is not None]
        entries = [recorded[run][i] for i in ids]
        runs.append({
            "run": run, "label": label,
            "retrieval": round(100 * sum(row["retrieval_hit"] for row in rows) / len(rows)),
            "correct": round(100 * sum(correct) / len(rows)),
            "by_type": {
                kind: round(100 * sum(c for c, row in zip(correct, rows) if row["type"] == kind)
                            / sum(1 for row in rows if row["type"] == kind))
                for kind in types
            },
            "key_facts": round(100 * sum(facts) / len(facts)),
            "agreement": {"agree": sum(decisive), "decisive": len(decisive)},
            "input_tokens": round(sum(e["usage"]["input_tokens"] for e in entries) / len(entries)),
            "figures_sent": sum(len(e["figures"]) for e in entries),
            "figures_cited": sum(len(e["citations"]["figures"]) for e in entries),
            "figure_cut": [row["id"] for row in sent if not row["figure_sent"]],
            "gain": None if run == "mmr" else interval(base, correct),
        })
    question = golden[example_id]
    example = {
        "id": example_id, "question": question["question"], "expected": question["expected_answer"],
        "key_facts": question["key_facts"],
        "runs": [
            {
                "run": run, "label": label, "answer": recorded[run][example_id]["answer"],
                "chunks": [f"{c['source']} #{c['chunk_id']}" for c in recorded[run][example_id]["chunks"]],
                "retrieval_hit": graded[run][example_id]["retrieval_hit"],
                "grade": graded[run][example_id]["grade"], "reason": graded[run][example_id]["reason"],
                "key_facts_found": graded[run][example_id]["key_facts_found"],
            }
            for run, label in RUNS.items() if run != "hybrid-named"
        ],
    }
    return {"questions": len(ids), "grader": graded["mmr"][ids[0]]["grader"], "runs": runs, "example": example}


def selection(questions: list[dict]) -> dict:
    """The part selector's result on every selection question, and one question worked through."""
    saved = json.loads((ROOT / "evals" / "part_cards.json").read_text())
    needs = {question_id: entry["need"] for question_id, entry in saved["needs"].items()}
    outcomes, example = [], None
    for question in (q for q in questions if q["type"] == "selection"):
        named = mentioned_documents(question["question"], set(PART_DOCUMENTS))
        verdicts = choose(saved["cards"], needs[question["id"]], named)
        chosen = chosen_parts(verdicts, needs[question["id"]])
        outcomes.append({"id": question["id"], "question": question["question"], "chosen": chosen,
                         "expected": question["answer_parts"], "right": is_right(chosen, question["answer_parts"])})
        if question["id"] == SELECTION_EXAMPLE:
            example = {
                "id": question["id"], "question": question["question"], "need": needs[question["id"]],
                "verdicts": [{"name": v.name, "passes": v.passes, "reasons": v.reasons,
                              "heat_w": None if v.heat_w is None else round(v.heat_w, 2)} for v in verdicts],
                "chosen": chosen,
            }
    card = next(card for card in saved["cards"] if card["document"] == "tlv1117")
    return {"outcomes": outcomes, "example": example, "card": {"part": card["part"], "kind": card["kind"],
            "variants": card["variants"], "evidence": card["evidence"]}}


def main() -> None:
    """Write the snapshot."""
    questions = json.loads(GOLDEN_SET.read_text())["questions"]
    golden = {question["id"]: question for question in questions}
    search = retrieval()
    variants = json.loads((ROOT / "evals" / "query_variants.json").read_text())["questions"][search["example"]["id"]]
    search["example"]["variants"] = {kind: variants[kind] for kind in ("rewrite", "hyde", "summary_hyde")}
    data = {
        "golden_set": {"questions": len(questions), "by_type": dict(Counter(q["type"] for q in questions))},
        "retrieval": search,
        "answers": answers(golden, search["example"]["id"]),
        "selection": selection(questions),
    }
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB).")


if __name__ == "__main__":
    main()
