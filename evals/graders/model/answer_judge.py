"""Model grader for answers: a local LLM judges whether an answer agrees with the reference.

A judge asked to score an answer with nothing to compare it to does poorly
when small (a fine-tuned 2B judge tried on 2026-12-02 could not tell right
answers from wrong ones; ``docs/TRADEOFFS.md``, section 14). The golden set holds
each question's expected answer and key facts, so the judge only has to answer
"does this answer agree with the reference?", which small models do much
better. ``AnswerJudge`` asks Qwen3.5-4B (4-bit, run on this Mac with MLX, the
same model the local ingestion summaries use) to grade an answer as correct,
partial or incorrect, with a one-sentence reason. A "not stated" question is
correct only when the answer says the datasheet does not give it and invents
no value.

Greedy decoding (temperature 0) gives the same grade on every run, and
``prompt_hash`` names the exact prompt and judge model, so the grade stage
(``evals/stages/grade.py``) reuses a saved grade until either changes. The
judge can still be wrong: the grade stage compares it with the code's
key-fact check, and a person reads where they disagree. No API is called.
"""

from __future__ import annotations

import hashlib
import json
import re

JUDGE = "mlx-community/Qwen3.5-4B-MLX-4bit"
GRADES = ("correct", "partial", "incorrect")

PROMPT = """You grade answers from a datasheet assistant against a reference answer.

Question: {question}
Reference answer: {expected}
{facts}
Answer to grade: {answer}

Grades:
- correct: agrees with the reference{fact_rule}; wording, units, formatting and citations like [C1] may differ, and extra correct detail is fine
- partial: right in part, or missing some of what the reference says
- incorrect: contradicts the reference, misses its point, or states a value the reference says is not given

Reply with JSON only: {{"grade": "correct" | "partial" | "incorrect", "reason": "<one sentence>"}}"""


def build_prompt(entry: dict) -> str:
    """The judge's prompt for one answer.

    Args:
        entry: The question's ``question``, ``type``, ``expected_answer`` and
            ``key_facts`` from the golden set, and the recorded ``answer``.
    """
    facts = entry.get("key_facts") or []
    if entry["type"] == "off_topic":
        fact_line = "The question is outside the provided documents. A correct answer says this and does not answer from outside knowledge."
        fact_rule = " by acknowledging that the topic is outside the available documents"
    elif entry["type"] == "not_stated":
        fact_line = "The datasheet does not state this: a correct answer says so and gives no invented value."
        fact_rule = " by saying the value is not stated"
    elif facts:
        fact_line = "Key facts a correct answer contains: " + "; ".join(facts)
        fact_rule = " and contains every key fact"
    else:
        fact_line, fact_rule = "", ""
    return PROMPT.format(
        question=entry["question"], expected=entry["expected_answer"], facts=fact_line,
        answer=entry["answer"].strip(), fact_rule=fact_rule,
    )


def parse_grade(text: str) -> dict:
    """Read the judge's JSON reply; an unreadable reply becomes ``{"grade": None}`` with the raw text kept."""
    match = re.search(r"\{.*\}", text, re.DOTALL)
    try:
        reply = json.loads(match.group()) if match else {}
    except json.JSONDecodeError:
        reply = {}
    grade = reply.get("grade")
    return {"grade": grade if grade in GRADES else None, "reason": reply.get("reason") or text.strip()[:300]}


def prompt_hash(entry: dict) -> str:
    """A hash of the judge's prompt and model, the key a saved grade is reused under."""
    return hashlib.sha256(f"{JUDGE}\n{build_prompt(entry)}".encode()).hexdigest()[:16]


class AnswerJudge:
    """The local judge, loaded on its first grade so that runs with every grade saved never load MLX."""

    def __init__(self) -> None:
        """Create the judge without loading the model."""
        self._model = None
        self._processor = None

    def grade(self, entry: dict) -> dict:
        """Grade one answer (``build_prompt`` says what ``entry`` holds).

        Returns:
            ``judge``, ``prompt_hash``, ``grade`` (one of ``GRADES``, or None
            when the reply could not be read) and ``reason``.
        """
        # Imported here so the tests and the code-only stages run without MLX installed.
        from mlx_vlm import generate, load
        from mlx_vlm.prompt_utils import apply_chat_template

        if self._model is None:
            self._model, self._processor = load(JUDGE)
        prompt = apply_chat_template(self._processor, self._model.config, build_prompt(entry), num_images=0, enable_thinking=False)
        reply = generate(self._model, self._processor, prompt, max_tokens=120, temperature=0.0, verbose=False).text
        return {"judge": JUDGE, "prompt_hash": prompt_hash(entry)} | parse_grade(reply)
