"""Stage ``report``: summarise a run's grades in one table per kind of grader, and compare it with a baseline run.

It reads the run's ``grades.jsonl`` and ``manifest.json`` and writes
``report.md`` (also printed). Every number is labelled with who gave it:
``[code]`` for a rule in code, ``[model]`` for the LLM judge, ``[human]`` for
the owner's review of the golden set. Against a baseline run it compares the
questions both runs graded, with a paired bootstrap interval
(``evals/shared/stats.py``): when the interval stays above 0, the gain is
unlikely to be luck in which questions the set holds.
"""

from __future__ import annotations

from collections.abc import Callable

from evals.graders.model.answer_judge import GRADES, JUDGE
from evals.shared.stats import paired_difference
from evals.stages.results_folder import ResultsFolder, read_lines, record_stage

TYPES = ["text", "table", "figure", "not_stated", "selection"]
CASES = ["direct", "false_premise", "missing_information", "selection_or_design", "off_topic"]


def _share(values: list) -> str:
    """The share of true values as a percentage, or ``-`` when there are none."""
    return f"{sum(values) / len(values):.0%}" if values else "-"


def _groups(rows: list[dict]) -> list[tuple[str, list[dict]]]:
    """Return overall rows followed by the present evidence types and benchmark cases."""
    groups = [("all", rows)]
    for field, labels in (("type", TYPES), ("case", CASES)):
        for label in labels:
            matching = [row for row in rows if row.get(field) == label]
            if matching:
                groups.append((label.replace("_", " ") if field == "case" else label, matching))
    return groups


def retrieval_table(rows: list[dict]) -> list[str]:
    """Retrieval scores from the retrieval stage, per type; empty when the stage has not run."""
    rows = [r for r in rows if r["code"]["final_hit"] is not None]
    if not rows:
        return []
    lines = [
        "## Retrieval [code]", "",
        "| group | n | hit in final | hit in pool | MRR | own document |", "|---|---|---|---|---|---|",
    ]
    for name, group in _groups(rows):
        code = [r["code"] for r in group]
        mrr = sum(1 / c["rank"] for c in code if c["rank"]) / len(code)
        lines.append(
            f"| {name} | {len(group)} | {_share([c['final_hit'] for c in code])} | {_share([c['pool_hit'] for c in code])}"
            f" | {mrr:.2f} | {_share([c['own_document'] for c in code])} |"
        )
    return lines + [""]


def answers_table(rows: list[dict]) -> list[str]:
    """Answer scores, code beside model, per type; empty when no answers were graded."""
    rows = [r for r in rows if r["model"]]
    if not rows:
        return []
    lines = [
        "## Answers", "",
        "| group | n | evidence given [code] | all key facts [code] | correct [model] | partial [model] | incorrect [model] |",
        "|---|---|---|---|---|---|---|",
    ]
    for name, group in _groups(rows):
        facts = [r["code"]["key_facts_found"] == 1 for r in group if r["code"]["key_facts_found"] is not None]
        grades = [r["model"]["grade"] for r in group]
        evidence = [r["code"]["answer_retrieval_hit"] for r in group if r["code"]["answer_retrieval_hit"] is not None]
        lines.append(
            f"| {name} | {len(group)} | {_share(evidence)} | {_share(facts)} | "
            + " | ".join(_share([g == grade for g in grades]) for grade in GRADES) + " |"
        )
    decisive = [r for r in rows if r["judge_agrees_with_key_facts"] is not None]
    disagreements = [r for r in decisive if not r["judge_agrees_with_key_facts"]]
    lines += [
        "",
        f"Judge ({JUDGE}) against the key-fact check, where the check is decisive: agrees on"
        f" {len(decisive) - len(disagreements)} of {len(decisive)}. Read each disagreement to tell which one is wrong:",
    ]
    lines += [
        f"- {r['id']}: judged {r['model']['grade']}, key facts {r['code']['key_facts_found']:.0%}. {r['model']['reason']}"
        for r in disagreements
    ]
    sent = [r for r in rows if r["code"]["figure_sent"] is not None]
    if sent:
        cut = [r["id"] for r in sent if not r["code"]["figure_sent"]]
        lines.append(
            f"\nFigure questions with relevant chunks: {len(sent)}. The figure delivery check passed in"
            f" {len(sent) - len(cut)} [code]" + (f" (not in {', '.join(cut)})" if cut else "") + "."
        )
    return lines + [""]


METRICS: dict[str, Callable[[dict], bool | None]] = {
    "hit in final [code]": lambda r: r["code"]["final_hit"],
    "evidence given [code]": lambda r: r["code"]["answer_retrieval_hit"],
    "all key facts [code]": lambda r: None if r["code"]["key_facts_found"] is None else r["code"]["key_facts_found"] == 1,
    "correct [model]": lambda r: r["model"]["grade"] == "correct" if r["model"] else None,
}


def comparison(rows: list[dict], baseline: list[dict], name: str) -> list[str]:
    """Each metric against the baseline on the questions both runs scored, with the paired gain and its 95% interval."""
    theirs = {r["id"]: r for r in baseline}
    table = []
    for metric, value in METRICS.items():
        pairs = [(value(theirs[r["id"]]), value(r)) for r in rows if r["id"] in theirs]
        pairs = [(a, b) for a, b in pairs if a is not None and b is not None]
        if not pairs:
            continue
        base, this = [a for a, _ in pairs], [b for _, b in pairs]
        difference, low, high = paired_difference(base, this)
        table.append(
            f"| {metric} | {len(pairs)} | {_share(this)} | {_share(base)} | {difference:+.1%} [{low:+.1%}, {high:+.1%}] |"
        )
    if not table:
        return [f"## Against {name}", "", "The two runs share no scored metric (one recorded retrieval, the other answers).", ""]
    return [f"## Against {name}", "", "| metric | n | this run | baseline | gain [95% interval] |", "|---|---|---|---|---|"] + table + [""]


def build_report(results: ResultsFolder, rows: list[dict], manifest: dict, baseline: ResultsFolder | None) -> str:
    """The whole report as Markdown."""
    golden = manifest["stages"]["report"]["golden_set"]
    lines = [f"# Evaluation results {results.name}", "", "| stage | finished at | commit | corpus |", "|---|---|---|---|"]
    for stage, entry in manifest["stages"].items():
        lines.append(f"| {stage} | {entry['at']} | {entry['commit']} | {entry.get('corpus', '-')} |")
    lines += [
        "",
        f"Golden set version {golden['version']}: {golden['questions']} questions, {golden['reviewed']} reviewed by the owner [human].",
        "",
    ]
    if golden.get("path"):
        lines += [f"Dataset file `{golden['path']}`.", ""]
    lines += retrieval_table(rows) + answers_table(rows)
    gaps = [row for row in rows if row.get("ingestion_gap")]
    if gaps:
        lines += ["## Ingestion gaps", ""]
        outcome = {
            None: "no answer recorded",
            True: "answer reported missing evidence",
            False: "answer did not report missing evidence",
        }
        for row in gaps:
            missing = row["code"].get("reported_missing_evidence")
            lines.append(f"- {row['id']} ({row['document']}) — {outcome[missing]}.")
        lines.append("")
    if baseline:
        lines += comparison(rows, list(read_lines(baseline.path("grades.jsonl")).values()), baseline.name)
    return "\n".join(lines)


def run_report(results: ResultsFolder, baseline: ResultsFolder | None = None) -> str:
    """Write and return ``report.md`` for ``results``, compared with ``baseline`` when given.

    Raises:
        FileNotFoundError: If the results have not been graded.
    """
    grades = results.path("grades.jsonl")
    if not grades.exists():
        raise FileNotFoundError(f"{grades} is missing; run the grade stage first.")
    manifest = record_stage(results, "report", baseline=baseline.name if baseline else None)
    text = build_report(results, list(read_lines(grades).values()), manifest, baseline)
    results.path("report.md").write_text(text + "\n")
    return text
