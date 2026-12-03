"""The golden set: questions with expected answers and the chunks that hold them, reviewed by a person.

``golden_set.json`` is the one source of truth every stage and grader reads;
``review.py`` is the local page where the owner checks and approves each question.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

GOLDEN_SET = Path(__file__).with_name("golden_set.json")


def load_questions() -> list[dict]:
    """Every question in the golden set, in file order."""
    return json.loads(GOLDEN_SET.read_text())["questions"]


def golden_set_version() -> str:
    """A short hash of the golden set file, so a run can say which version it was graded against."""
    return hashlib.sha256(GOLDEN_SET.read_bytes()).hexdigest()[:16]
