"""Grade recorded answers against the golden set's expected answers with a local model.

A judge asked to score an answer with nothing to compare it to does poorly
when small (a fine-tuned 2B judge tried on 2026-12-02 could not tell right
answers from wrong ones; ``docs/TRADEOFFS.md``, section 14). The golden set holds
each question's expected answer and key facts, so grading only has to answer
"does this answer agree with the reference?", which small models do much
better. This script asks Qwen3.5-4B (4-bit, run on this Mac with MLX, the
same model the local ingestion summaries use) to grade each answer in a file
written by ``evals/record_answers.py`` as correct, partial or incorrect, with
a one-sentence reason. A "not stated" question is correct only when the
answer says the datasheet does not give it and invents no value.

Grades are saved beside the answers (``answers-x.jsonl`` gives
``graded-x.jsonl``), each with a hash of the exact prompt and grader model
that made it, so a grade is redone whenever the answer, the question, the
reference or the grader changes, and reused otherwise; each row also names
its grader in plain text (``grader``), since the hash cannot be read back. Answers to an older
wording of a question are left out and listed (``record_answers.py`` answers
them again). For a figure question, each row also says whether a figure of a
relevant chunk reached the model (``figure_sent``): the chunk can be found
while its figure is cut by the per-answer figure limit.

Grades are compared with the code's key-fact check (``key_facts.py:
key_facts_found``): where the two disagree, one of them is wrong, and the
list of disagreements is what a person reads to tell which. Greedy decoding
(temperature 0) gives the same grade on every run. No API is called.

Given several answer files, it grades each and compares them with the first
question by question (``comparison``), with a paired bootstrap interval on the
share graded correct, so a change of search can be judged by its answers.

Usage:
    python -m evals.grade_answers evals/results/answers-gemini-3.5-flash-lite-mmr.jsonl
    python -m evals.grade_answers evals/results/answers-gemini-3.5-flash-lite-mmr.jsonl \\
        evals/results/answers-gemini-3.5-flash-lite-hybrid.jsonl
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from evals.key_facts import key_facts_found
from evals.scoring import GOLDEN_SET, score_question
from evals.stats import paired_difference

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


def prompt_hash(entry: dict) -> str:
    """A hash of the grading prompt and the grader model, the key a saved grade is reused under."""
    return hashlib.sha256(f"{GRADER}\n{build_prompt(entry)}".encode()).hexdigest()[:16]


def figure_sent(entry: dict, relevant: set[str]) -> bool | None:
    """For a figure question, whether a figure of a relevant chunk was sent to the model.

    None for other questions, and when no relevant chunk with figures was
    retrieved (retrieval missed, which ``retrieval_hit`` already reports).
    """
    if entry["type"] != "figure":
        return None
    labels = {chunk["label"] for chunk in entry["chunks"] if chunk["record_id"] in relevant and chunk["image_paths"]}
    if not labels:
        return None
    return any(figure["chunk"] in labels for figure in entry["figures"])


def graded_path(answers: Path) -> Path:
    """Where the grades of ``answers-x.jsonl`` go: ``graded-x.jsonl`` beside it.

    Raises:
        ValueError: If the name does not start with ``answers-``, since the
            grades would then overwrite the answers.
    """
    if not answers.name.startswith("answers-"):
        raise ValueError(f"{answers} is not an answers-*.jsonl file written by evals/record_answers.py")
    return answers.with_name("graded-" + answers.name.removeprefix("answers-"))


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
    sent = [row for row in rows if row.get("figure_sent") is not None]
    if sent:
        missing = [row["id"] for row in sent if not row["figure_sent"]]
        lines.append(
            f"\nFigure questions whose relevant chunk was found: {len(sent)}; its figure reached the model in"
            f" {len(sent) - len(missing)}" + (f" (not in {', '.join(missing)})" if missing else "")
        )
    return "\n".join(lines)


def grade_file(answers: Path, grader: list) -> list[dict]:
    """Grade every answer in ``answers`` against the current golden set, and return all grades in question order.

    Each answer is graded against the golden set as it is now, not as it was
    when the answer was recorded, so a corrected reference applies to every
    run; an answer to an older wording of its question is left out and
    listed. A saved grade is reused while its prompt and grader
    (``prompt_hash``) are unchanged. The key-fact check, its agreement,
    retrieval and ``figure_sent`` are recomputed every time, since they cost
    nothing. ``grader`` holds the loaded model and processor once loaded, so
    several files share one load.

    Raises:
        ValueError: If ``answers`` is not named ``answers-*.jsonl`` (``graded_path``).
    """
    out = graded_path(answers)
    golden = {question["id"]: question for question in json.loads(GOLDEN_SET.read_text())["questions"]}
    saved = {row["id"]: row for row in map(json.loads, filter(None, out.read_text().splitlines()))} if out.exists() else {}
    # The last line of a question counts, as in record_answers.py.
    recorded = {entry["id"]: entry for entry in map(json.loads, filter(None, answers.read_text().splitlines()))}
    entries, outdated = [], []
    for entry in recorded.values():
        if entry.get("error") or entry["id"] not in golden:
            continue
        question = golden[entry["id"]]
        if entry["question"] != question["question"]:
            outdated.append(entry["id"])
            continue
        reference = {key: question.get(key) for key in ("type", "expected_answer", "key_facts")}
        relevant = set(question["relevant_record_ids"])
        found = [(chunk["record_id"], chunk["source"]) for chunk in entry["chunks"]]
        entries.append(entry | reference | {
            "retrieval_hit": score_question(question, found, []).final_hit,
            "figure_sent": figure_sent(entry | reference, relevant),
        })
    if outdated:
        print(f"{answers.name}: left out {len(outdated)} answers to an older wording ({', '.join(outdated)}); record them again.")
    todo = [e for e in entries if saved.get(e["id"], {}).get("prompt_hash") != prompt_hash(e)]
    if todo:
        # Imported here so the summary and tests run without MLX installed.
        from mlx_vlm import generate, load
        from mlx_vlm.prompt_utils import apply_chat_template

        if not grader:
            grader.extend(load(GRADER))
        model, processor = grader
    for number, entry in enumerate(todo, start=1):
        prompt = apply_chat_template(processor, model.config, build_prompt(entry), num_images=0, enable_thinking=False)
        reply = generate(model, processor, prompt, max_tokens=120, temperature=0.0, verbose=False).text
        saved[entry["id"]] = {"id": entry["id"], "prompt_hash": prompt_hash(entry)} | parse_grade(reply)
        print(f"[{number}/{len(todo)}] {answers.name} {entry['id']}: {saved[entry['id']]['grade']}")
    rows = []
    for entry in entries:
        facts = key_facts_found(entry["answer"], entry["key_facts"] or [])
        # A matching prompt_hash means GRADER made the grade, since the hash covers its name.
        grade = {key: saved[entry["id"]][key] for key in ("id", "prompt_hash", "grade", "reason")} | {"grader": GRADER}
        rows.append(grade | {
            "type": entry["type"], "key_facts_found": facts, "agrees": agrees(grade["grade"], facts),
            "retrieval_hit": entry["retrieval_hit"], "figure_sent": entry["figure_sent"],
        })
    out.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows))
    return rows


def comparison(runs: dict[str, list[dict]]) -> str:
    """Each run against the first on the questions both answered: retrieval hits, correct answers, and the paired gain."""
    names = list(runs)
    common = set.intersection(*({row["id"] for row in rows} for rows in runs.values()))
    by_id = {name: {row["id"]: row for row in rows} for name, rows in runs.items()}
    ids = sorted(common)
    every = set.union(*({row["id"] for row in rows} for rows in runs.values()))
    correct = {name: [by_id[name][i]["grade"] == "correct" for i in ids] for name in names}
    lines = [f"On the {len(ids)} questions every run answered (correct = graded correct by {GRADER}):"]
    if every - common:
        lines.append(f"Left out, missing from at least one run: {', '.join(sorted(every - common))}")
    lines.append(f"{'run':<46} {'retrieval':>9} {'correct':>8}  gain over {names[0]} [95% interval]")
    for name in names:
        hit = sum(by_id[name][i]["retrieval_hit"] for i in ids) / len(ids)
        rate = sum(correct[name]) / len(ids)
        gain = ""
        if name != names[0]:
            difference, low, high = paired_difference(correct[names[0]], correct[name])
            gain = f"  {difference:+.1%} [{low:+.1%}, {high:+.1%}]"
        lines.append(f"{name:<46} {hit:>9.0%} {rate:>8.0%}{gain}")
    for kind in sorted({by_id[names[0]][i]["type"] for i in ids}):
        subset = [n for n, i in enumerate(ids) if by_id[names[0]][i]["type"] == kind]
        cells = " ".join(f"{sum(correct[name][n] for n in subset) / len(subset):>6.0%}" for name in names)
        lines.append(f"  {kind:<11} n={len(subset):<3} correct: {cells}")
    return "\n".join(lines)


def main() -> None:
    """Grade each answer file, print its summary, and compare the runs when there are several."""
    parser = argparse.ArgumentParser(description="Grade recorded answers against the expected answers, locally.")
    parser.add_argument("answers", type=Path, nargs="+", help="files written by evals/record_answers.py; the first is the baseline")
    args = parser.parse_args()
    grader: list = []
    runs = {path.stem.replace("answers-", ""): grade_file(path, grader) for path in args.answers}
    for name, rows in runs.items():
        print(f"\n{name}\n{summary(rows)}")
    if len(runs) > 1:
        print("\n" + comparison(runs))


if __name__ == "__main__":
    main()
