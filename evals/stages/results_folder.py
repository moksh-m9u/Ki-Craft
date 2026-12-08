"""One configuration's results folder: its name, its files, and the manifest that says how each stage made them.

A configuration is the answer model plus a search: ``live``, the hybrid
search the API runs; ``mmr``, the live search before it
(``evals/shared/mmr_search.py``); or ``hybrid`` / ``hybrid-named``, the
in-memory hybrid search of ``evals/shared/corpus_search.py``. Its results live
in ``evals/results/<model>-<label>/``, where ``FOLDER_LABELS`` gives each
search's label; the two database searches keep the names their results were
first saved under (``live-hybrid``, ``live-mmr``), so two searches never share
a folder. The folder holds the latest results, not one execution:
running a stage again updates it in place and reuses what is still current,
so a rerun costs only what changed.

The files, each one JSON line per question:

* ``retrieval.jsonl``: what search returned (stage ``retrieval``);
* ``answers.jsonl``: the answers and what the model saw (stage ``answers``);
* ``grades.jsonl``: every score, code and model kept apart (stage ``grade``);

plus ``report.md`` (stage ``report``) and ``manifest.json``, which records
for each stage when it ran, at which commit, on which version of the golden
set and the corpus, and with which settings.
"""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path

from config.settings import GENERATION_MODEL
from evals.dataset import GOLDEN_SET, golden_set_version, load_questions

RESULTS_DIR = Path(__file__).resolve().parents[1] / "results"
ROOT = RESULTS_DIR.parents[1]
# Each search and the label its results folder carries.
FOLDER_LABELS = {"live": "live-hybrid", "mmr": "live-mmr", "hybrid": "hybrid", "hybrid-named": "hybrid-named"}
SEARCHES = tuple(FOLDER_LABELS)


@dataclass(frozen=True)
class ResultsFolder:
    """One configuration's results folder.

    Attributes:
        search: One of ``SEARCHES``.
        model: The answer model's id.
        folder: Where its files are.
        dataset: The question file this folder belongs to.
    """

    search: str
    model: str
    folder: Path
    dataset: Path = GOLDEN_SET

    @property
    def name(self) -> str:
        """The folder's name, which the report and comparisons use."""
        return self.folder.name

    def path(self, file: str) -> Path:
        """One of the folder's files."""
        return self.folder / file


def open_results(
    search: str, model: str = GENERATION_MODEL, results_dir: Path = RESULTS_DIR, *, dataset: Path = GOLDEN_SET
) -> ResultsFolder:
    """The results folder for ``search`` with ``model``, created if needed.

    A custom dataset gets a suffix derived from its path, so edits keep the
    same results and files with the same basename can coexist.

    Raises:
        ValueError: If ``search`` is not one of ``SEARCHES``.
    """
    if search not in SEARCHES:
        raise ValueError(f"Unknown search {search!r}; choose one of {', '.join(SEARCHES)}")
    dataset = dataset.resolve()
    name = f"{model}-{FOLDER_LABELS[search]}"
    if dataset != GOLDEN_SET.resolve():
        label = dataset.relative_to(ROOT) if dataset.is_relative_to(ROOT) else dataset
        name += f"--{dataset.stem}-{sha256(label.as_posix().encode()).hexdigest()[:10]}"
    folder = results_dir / name
    folder.mkdir(parents=True, exist_ok=True)
    return ResultsFolder(search, model, folder, dataset)


def read_lines(path: Path) -> dict[str, dict]:
    """A JSON-lines file as ``{id: line}``; the last line of an id counts, and a missing file is empty."""
    if not path.exists():
        return {}
    return {row["id"]: row for row in map(json.loads, filter(None, path.read_text().splitlines()))}


def write_lines(path: Path, rows: list[dict]) -> None:
    """Write ``rows`` as JSON lines, replacing the file."""
    path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows))


def _commit() -> str:
    """The current commit, with ``-dirty`` when the working tree has changes, or ``unknown`` outside git."""
    try:
        commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"
    return f"{commit}-dirty" if dirty else commit


def record_stage(results: ResultsFolder, stage: str, **details: object) -> dict:
    """Add one stage's entry to ``manifest.json`` and return the whole manifest.

    The entry holds when the stage ran, the commit, the golden set's version
    and how many of its questions are reviewed, plus ``details`` (the
    corpus fingerprint, settings, counts).
    """
    path = results.path("manifest.json")
    manifest = json.loads(path.read_text()) if path.exists() else {"results": results.name, "search": results.search, "model": results.model, "stages": {}}
    dataset = results.dataset
    if dataset == GOLDEN_SET:
        questions = load_questions()
        golden = {"version": golden_set_version()}
    else:
        questions = load_questions(dataset)
        label = dataset.relative_to(ROOT) if dataset.is_relative_to(ROOT) else dataset
        golden = {"path": label.as_posix(), "version": golden_set_version(dataset)}
    golden.update(questions=len(questions), reviewed=sum(q["reviewed"] for q in questions))
    manifest["stages"][stage] = {
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
        "commit": _commit(),
        "golden_set": golden,
    } | details
    path.write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n")
    return manifest
