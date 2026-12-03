"""Statistics for comparing two evaluation runs on the same questions."""

from __future__ import annotations

import numpy as np


def paired_difference(base: list[bool], other: list[bool], rounds: int = 10000) -> tuple[float, float, float]:
    """How much more often ``other`` succeeds than ``base`` on the same questions, with a 95% bootstrap interval.

    ``base`` and ``other`` hold one success flag per question, in the same
    order (a retrieval hit, or an answer graded correct).

    Each round redraws the questions with replacement and takes the mean of the
    per-question differences (1, 0 or -1). When the interval stays above 0, the
    lead is unlikely to be luck in which questions the set happens to hold.

    Returns:
        The difference in success rate, and the interval's low and high ends.
    """
    differences = np.array([int(b) - int(a) for a, b in zip(base, other)])
    draws = np.random.default_rng(0).integers(0, len(differences), (rounds, len(differences)))
    means = differences[draws].mean(axis=1)
    return float(differences.mean()), float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))
