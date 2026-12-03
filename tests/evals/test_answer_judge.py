"""Tests for the model judge's prompt and reply handling in ``evals/graders/model/answer_judge.py`` (no model loaded)."""

from __future__ import annotations

from evals.graders.model.answer_judge import build_prompt, parse_grade, prompt_hash

FACT = {
    "type": "text", "question": "What is the LM317's output range?", "expected_answer": "1.25 V to 37 V.",
    "key_facts": ["1.25 V", "37 V"], "answer": "From 1.25 V up to 37 V [C1].",
}


def test_prompt_lists_key_facts_and_requires_them() -> None:
    prompt = build_prompt(FACT)
    assert "Key facts a correct answer contains: 1.25 V; 37 V" in prompt
    assert "agrees with the reference and contains every key fact" in prompt
    assert "Answer to grade: From 1.25 V up to 37 V [C1]." in prompt


def test_not_stated_prompt_asks_for_a_refusal_without_invented_values() -> None:
    prompt = build_prompt(FACT | {"type": "not_stated", "key_facts": []})
    assert "a correct answer says so and gives no invented value" in prompt
    assert "Key facts" not in prompt


def test_parse_grade_reads_json_inside_extra_text() -> None:
    assert parse_grade('Sure: {"grade": "partial", "reason": "Misses 37 V."}') == {"grade": "partial", "reason": "Misses 37 V."}
    unreadable = parse_grade("I think it is fine.")
    assert unreadable["grade"] is None and unreadable["reason"] == "I think it is fine."


def test_prompt_hash_changes_with_the_answer_or_the_reference() -> None:
    assert prompt_hash(FACT) == prompt_hash(dict(FACT))
    assert prompt_hash(FACT) != prompt_hash(FACT | {"answer": "1.2 V to 37 V."})
    assert prompt_hash(FACT) != prompt_hash(FACT | {"key_facts": ["1.25 V"]})
