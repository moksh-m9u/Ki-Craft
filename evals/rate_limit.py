"""Pacing for Gemini's free tier, shared by every evaluation script that calls it."""

from __future__ import annotations

import time

# Gemini's free tier allows 15 requests a minute per model; stay just under it.
SECONDS_PER_CALL = 4.2


def wait_for_next_call(started: float) -> None:
    """Sleep until ``SECONDS_PER_CALL`` has passed since ``started`` (a ``time.monotonic()`` reading)."""
    time.sleep(max(0.0, SECONDS_PER_CALL - (time.monotonic() - started)))
