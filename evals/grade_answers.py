"""Grade recorded answers against the golden set's expected answers with a local model.

``evals/judge_answers.py`` asks a judge to score an answer with nothing to
compare it to, which a small model does poorly. The golden set already holds
each question's expected answer and key facts, so grading only has to answer
"does this answer agree with the reference?", which small models do much
better. This script asks Qwen3.5-4B (4-bit, run on this Mac with MLX, the
same model the local ingestion summaries use) to grade each answer in a file
written by ``evals/record_answers.py`` as correct, partial or incorrect, with
a one-sentence reason. A "not stated" question is correct only when the
answer says the datasheet does not give it and invents no value.

Grades are compared with the code's key-fact check (``judge_answers.py:
key_facts_found``): where the two disagree, one of them is wrong, and the
list of disagreements is what a person reads to tell which. Greedy decoding
(temperature 0) gives the same grade on every run. No API is called.

Usage:
    python -m evals.grade_answers evals/results/answers-gemini-3.5-flash-lite-mmr.jsonl
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from pathlib import Path

from evals.judge_answers import key_facts_found

GRADER = "mlx-community/Qwen3.5-4B-MLX-4bit"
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
    """The grading prompt for one recorded answer."""
    facts = entry.get("key_facts") or []
    if entry["type"] == "not_stated":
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
    """Read the model's JSON reply; an unreadable reply becomes ``{"grade": None}`` with the raw text kept."""
    match = re.search(r"\{.*\}", text, re.DOTALL)
    try:
        reply = json.loads(match.group()) if match else {}
    except json.JSONDecodeError:
        reply = {}
    grade = reply.get("grade")
    return {"grade": grade if grade in GRADES else None, "reason": reply.get("reason") or text.strip()[:300]}


def agrees(grade: str | None, facts: float | None) -> bool | None:
    """Whether a grade matches the key-fact check: all facts found means correct, none means incorrect.

    Returns None when the check has nothing to say (a "not stated" question,
    or some but not all facts found, where "partial" and "correct" are both
    defensible).
    """
    if facts is None or 0 < facts < 1:
        return None
    return grade == ("correct" if facts == 1 else "incorrect")


def summary(rows: list[dict]) -> str:
    """Grades per question type, and how often they agree with the key-fact check."""
    lines = [f"{'type':<11} {'n':>3} {'correct':>8} {'partial':>8} {'incorr.':>8} {'agrees':>7}"]
    for kind in sorted({row["type"] for row in rows}) + ["all"]:
        group = [row for row in rows if kind in ("all", row["type"])]
        counts = Counter(row["grade"] for row in group)
        checked = [row["agrees"] for row in group if row["agrees"] is not None]
        agreement = f"{sum(checked) / len(checked):>7.0%}" if checked else f"{'-':>7}"
        lines.append(
            f"{kind:<11} {len(group):>3} " + " ".join(f"{counts[g]:>8}" for g in GRADES) + f" {agreement}"
        )
    disagreements = [row for row in rows if row["agrees"] is False]
    lines.append(f"\nDisagreements with the key-fact check ({len(disagreements)}):")
    lines += [f"  {row['id']:<13} graded {row['grade']}, facts {row['key_facts_found']:.0%}: {row['reason']}" for row in disagreements]
    return "\n".join(lines)


def main() -> None:
    """Grade every recorded answer not yet graded, then print the summary."""
    parser = argparse.ArgumentParser(description="Grade recorded answers against the expected answers, locally.")
    parser.add_argument("answers", type=Path, help="a file written by evals/record_answers.py")
    args = parser.parse_args()
    out = args.answers.with_name(args.answers.name.replace("answers-", "graded-"))
    graded = {json.loads(line)["id"]: json.loads(line) for line in out.read_text().splitlines()} if out.exists() else {}
    entries = [json.loads(line) for line in args.answers.read_text().splitlines() if line]
    todo = [entry for entry in entries if entry["id"] not in graded and not entry.get("error")]
    if todo:
        from mlx_vlm import generate, load
        from mlx_vlm.prompt_utils import apply_chat_template

        model, processor = load(GRADER)
        for number, entry in enumerate(todo, start=1):
            prompt = apply_chat_template(processor, model.config, build_prompt(entry), num_images=0, enable_thinking=False)
            reply = generate(model, processor, prompt, max_tokens=120, temperature=0.0, verbose=False).text
            facts = key_facts_found(entry["answer"], entry["key_facts"] or [])
            row = {"id": entry["id"], "type": entry["type"], "key_facts_found": facts} | parse_grade(reply)
            row["agrees"] = agrees(row["grade"], facts)
            graded[entry["id"]] = row
            with out.open("a") as file:
                file.write(json.dumps(row, ensure_ascii=False) + "\n")
            print(f"[{number}/{len(todo)}] {entry['id']}: {row['grade']}")
    print(summary([graded[entry["id"]] for entry in entries if entry["id"] in graded]))


if __name__ == "__main__":
    main()
