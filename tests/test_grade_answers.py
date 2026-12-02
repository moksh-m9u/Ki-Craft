"""Tests for the prompt and reply handling in ``evals/grade_answers.py`` (no model loaded)."""

from __future__ import annotations

from evals.grade_answers import agrees, build_prompt, comparison, parse_grade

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


def test_agreement_only_where_the_fact_check_is_decisive() -> None:
    assert agrees("correct", 1.0) is True
    assert agrees("partial", 1.0) is False
    assert agrees("incorrect", 0.0) is True
    assert agrees("correct", 0.5) is None
    assert agrees("correct", None) is None


def test_comparison_reports_each_run_against_the_first_on_shared_questions() -> None:
    def rows(grades: list[str]) -> list[dict]:
        return [{"id": f"q{n}", "type": "text", "grade": g, "retrieval_hit": g == "correct"} for n, g in enumerate(grades)]

    report = comparison({"mmr": rows(["correct", "incorrect", "incorrect"]), "hybrid": rows(["correct", "correct", "correct"])})
    assert "On the 3 questions every run answered" in report
    assert "mmr" in report and "33%" in report
    assert "hybrid" in report and "+66.7%" in report
