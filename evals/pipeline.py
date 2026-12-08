"""The evaluation pipeline: one command runs the stages in order for one configuration.

    golden set -> retrieval -> answers -> grade -> report
    (dataset/)    (record what the system does)   (graders/)  (report.md)

A configuration is the answer model plus a search (``stages/results_folder.py``), its results kept in
``evals/results/<model>-<search>/``. Each stage reads what the stages before it
wrote there and reuses whatever is still current, so running the pipeline
again costs only what changed: answers are re-made only for new or reworded
questions or a changed corpus, and the judge runs only on new answers.

What each stage costs:

* ``retrieval``: reads the ``dev`` database; the embedding Space only for new question wordings.
* ``answers``: Gemini, one call per question without a current answer, 15 a minute.
* ``grade``: code graders, free; the local MLX judge only for answers not judged yet.
* ``report``: nothing; compares with ``--baseline`` when given.

Usage:
    python -m evals.pipeline
    python -m evals.pipeline --search hybrid-named --stages grade,report --baseline gemini-3.5-flash-lite-live-mmr
    python -m evals.pipeline --stages retrieval,grade,report
    python -m evals.pipeline --reviewed-only --limit 3
"""

from __future__ import annotations

import argparse
from pathlib import Path

from evals.dataset import GOLDEN_SET, load_questions
from evals.stages.results_folder import RESULTS_DIR, SEARCHES, ResultsFolder, open_results

STAGES = ("retrieval", "answers", "grade", "report")


def _stages(text: str) -> list[str]:
    """Parse ``--stages``: names from ``STAGES``, comma-separated, run in pipeline order whatever order they are given."""
    chosen = {name.strip() for name in text.split(",") if name.strip()}
    unknown = chosen - set(STAGES)
    if unknown:
        raise argparse.ArgumentTypeError(f"unknown stage(s) {', '.join(sorted(unknown))}; choose from {', '.join(STAGES)}")
    return [stage for stage in STAGES if stage in chosen]


def _baseline(name: str) -> ResultsFolder:
    """Graded results in ``evals/results/`` to compare with, by folder name."""
    folder = RESULTS_DIR / name
    if not (folder / "grades.jsonl").exists():
        graded = sorted(path.name for path in RESULTS_DIR.iterdir() if (path / "grades.jsonl").exists())
        raise argparse.ArgumentTypeError(f"no graded results named {name!r}; graded: {', '.join(graded)}")
    return ResultsFolder(search="", model="", folder=folder)


def main() -> None:
    """Parse arguments and run the chosen stages for one configuration."""
    parser = argparse.ArgumentParser(description="Run the evaluation pipeline for one configuration.")
    parser.add_argument("--search", choices=SEARCHES, default="live", help="live (the API's hybrid search), mmr (the old live search), or in-memory hybrid search over all or the named datasheets")
    parser.add_argument("--stages", type=_stages, default=list(STAGES), help=f"comma-separated, from {','.join(STAGES)} (default: all)")
    parser.add_argument("--baseline", type=_baseline, help="graded results in evals/results/ to compare with, by folder name")
    parser.add_argument("--dataset", type=Path, default=GOLDEN_SET, help="path to a golden-set JSON file")
    parser.add_argument("--reviewed-only", action="store_true", help="only questions the owner has reviewed")
    parser.add_argument("--limit", type=int, help="answer at most this many new questions")
    args = parser.parse_args()

    if args.limit is not None and args.limit < 0:
        parser.error("--limit must be zero or greater")
    try:
        questions = load_questions(args.dataset)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        parser.error(f"could not read dataset {args.dataset}: {exc}")
    if args.reviewed_only:
        questions = [question for question in questions if question["reviewed"]]
    if not questions:
        parser.error("the selected dataset and review filter contain no questions")
    results = open_results(args.search, dataset=args.dataset)
    print(f"Results {results.name}: stages {', '.join(args.stages)}; {len(questions)} questions.")
    # Imported when needed, so grading and reporting load neither the database code nor the model libraries.
    if "retrieval" in args.stages:
        from evals.stages.retrieval import run_retrieval

        run_retrieval(results, questions)
    if "answers" in args.stages:
        from evals.stages.answers import run_answers

        run_answers(results, questions, args.limit)
    if "grade" in args.stages:
        from evals.stages.grade import run_grade

        run_grade(results, questions)
    if "report" in args.stages:
        from evals.stages.report import run_report

        print("\n" + run_report(results, args.baseline))


if __name__ == "__main__":
    main()
