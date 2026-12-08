"""The golden set: questions with expected answers and the chunks that hold them, reviewed by a person.

``golden_set.json`` is the default dataset. The pipeline can select a different
file, and ``review.py`` lets the owner check and approve its questions.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

GOLDEN_SET = Path(__file__).with_name("golden_set.json")


def load_questions(dataset: Path = GOLDEN_SET) -> list[dict]:
    """Read the questions from the selected JSON file in file order."""
    questions = json.loads(dataset.read_text(encoding="utf-8"))["questions"]
    if not isinstance(questions, list):
        raise ValueError("questions must be a list")
    ids = [question["id"] for question in questions]
    if len(ids) != len(set(ids)):
        raise ValueError("question IDs must be unique")
    return questions


def golden_set_version(dataset: Path = GOLDEN_SET) -> str:
    """Hash the exact dataset file contents for the run manifest."""
    return hashlib.sha256(dataset.read_bytes()).hexdigest()[:16]
