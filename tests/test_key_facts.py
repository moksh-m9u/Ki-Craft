"""Tests for the key-fact check in ``evals/key_facts.py`` (no model, no network)."""

from __future__ import annotations

from evals.key_facts import key_facts_found


def test_key_facts_ignore_spacing_and_case() -> None:
    assert key_facts_found("Range 1.25V to 37 v", ["1.25 V", "37 V"]) == 1.0
    assert key_facts_found("Range 1.25 V only", ["1.25 V", "37 V"]) == 0.5
    assert key_facts_found("Not stated.", []) is None


def test_key_facts_read_latex_and_number_words() -> None:
    answer = r"Place it within six inches; use $0.1\mu\text{F}$ and expect $1.9\text{ V}$."
    assert key_facts_found(answer, ["6 inches", "0.1 uF", "1.9 V"]) == 1.0


def test_key_facts_match_whole_values_only() -> None:
    assert key_facts_found("Uses a 240 ohm resistor", ["24"]) == 0.0
    assert key_facts_found("Uses a 24Ω resistor", ["24"]) == 1.0
    assert key_facts_found("C2 is 0.1 µF", ["1 uF"]) == 0.0
    assert key_facts_found("a 21000 uF capacitor", ["1000"]) == 0.0
    assert key_facts_found("-40 to 105 °C", ["105"]) == 1.0
