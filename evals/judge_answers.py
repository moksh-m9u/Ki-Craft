"""Score recorded answers with a local judge model, and check each answer's key facts in code.

Reads a file written by ``evals/record_answers.py`` and scores every answer
with ``kaushik-harsh-99/Qwen3.5-2B-RAG-Decision``: Qwen3.5-2B fine-tuned to
read a question, the retrieved evidence (text and images) and an answer, and
to return a score from 0 to 1 per rubric criterion (correctness,
faithfulness, citation accuracy, visual grounding and others) in one forward
pass. It runs on this machine (Apple GPU through PyTorch's MPS backend), so
scoring costs no API calls.

How it is used, matching the model's own ``inference.py`` and training data:

* the prompt follows the training layout (``### Question``, ``### Retrieved
  Evidence``, ``### Candidate Response to Evaluate``); text evidence is
  labelled ``[ref-1]``... and figures ``[image-1]``..., so our ``C1`` and
  ``IMG1`` labels, in the evidence and in the answer's citations, are renamed
  to those;
* figures are passed as images in evidence order, shrunk to fit 768 pixels;
* the last token's hidden state goes through the model's decision head
  (``decision_head.safetensors``, one output per criterion) and a sigmoid,
  then each score is mapped through its calibration curve (``calibrators.json``).

Beside the judge, ``key_facts_found`` checks in code whether the answer
contains each of the question's key facts, so the judge's correctness score
can be compared with a check that needs no model.

Usage:
    python -m evals.judge_answers evals/results/answers-gemini-3.5-flash-lite-mmr.jsonl
"""

from __future__ import annotations

import argparse
import json
import re
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
JUDGE = "kaushik-harsh-99/Qwen3.5-2B-RAG-Decision"
# The exact model version scored with, so a later upload of the model cannot change the scores silently.
JUDGE_REVISION = "bd32c68cdb76a33ba843813d8a1c33aa5f5807bc"
MAX_TOKENS = 8192
# Characters of each chunk's original text in the prompt; the summary and tables carry the rest.
RAW_TEXT_CHARS = 1500

TEXT_CRITERIA = [
    "context_relevance", "context_precision", "context_completeness", "context_consistency",
    "evidence_sufficiency", "answer_relevance", "answer_correctness", "answer_completeness",
    "answer_conciseness", "answer_clarity", "instruction_adherence", "faithfulness",
    "hallucination_avoidance", "contradiction_avoidance", "citation_accuracy", "citation_completeness",
    "logical_consistency", "numerical_accuracy", "multi_hop_reasoning", "temporal_accuracy",
    "uncertainty_handling", "abstention_correctness",
]
VISUAL_CRITERIA = ["image_relevance", "visual_grounding", "visual_interpretation", "cross_modal_consistency"]
REPORTED = [
    "answer_correctness", "faithfulness", "hallucination_avoidance", "citation_accuracy",
    "evidence_sufficiency", "abstention_correctness", "visual_grounding",
]


NUMBER_WORDS = {
    "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
    "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10",
}


def normalise(text: str) -> str:
    """Reduce text to a form where equal values compare equal.

    The answers often write values in LaTeX (``$0.1\\mu\\text{F}$``) or spell small
    numbers ("six inches"), so LaTeX commands, dollar signs and braces are
    removed, Greek letters are spelled the plain way (``\\mu`` and ``µ`` become
    ``u``, ``\\Omega`` becomes ``Ω``), number words become digits, and case and
    spaces are dropped: ``$1.9\\text{ V}$``, ``1.9V`` and ``1.9 v`` all become ``1.9v``.
    """
    text = re.sub(r"\\text\{([^}]*)\}", r"\1", text)
    text = text.replace("\\mu", "u").replace("\\Omega", "Ω").replace("\\,", "").replace("\\%", "%")
    text = re.sub(r"[${}_]", "", text).lower()
    text = re.sub(r"\b(" + "|".join(NUMBER_WORDS) + r")\b", lambda m: NUMBER_WORDS[m.group(1)], text)
    return re.sub(r"\s+", "", text).replace("−", "-").replace("µ", "u").replace("μ", "u")


def key_facts_found(answer: str, facts: list[str]) -> float | None:
    """The share of key facts the answer contains, or None when the question has none (not stated)."""
    if not facts:
        return None
    text = normalise(answer)
    return sum(normalise(fact) in text for fact in facts) / len(facts)


def relabel(text: str) -> str:
    """Rename our prompt labels to the judge's: ``C3`` becomes ``ref-3``, ``IMG2`` becomes ``image-2``."""
    text = re.sub(r"\bIMG(\d+)\b", r"image-\1", text)
    return re.sub(r"\bC(\d+)\b", r"ref-\1", text)


def build_prompt(entry: dict, raw_chars: int = RAW_TEXT_CHARS) -> tuple[str, list[str]]:
    """The judge prompt for one recorded answer, and the figure files in evidence order."""
    figures = entry["figures"]
    criteria = TEXT_CRITERIA + (VISUAL_CRITERIA if figures else [])
    kind = "multimodal" if figures else "text-based"
    interaction = "multimodal interaction" if figures else "interaction"
    evidence = []
    for number, chunk in enumerate(entry["chunks"], start=1):
        parts = [f"[ref-{number}] Document: {chunk['source']}", chunk["summary"].strip()]
        if raw_chars and chunk["raw_text"] and chunk["raw_text"].strip() != chunk["summary"].strip():
            parts.append(chunk["raw_text"].strip()[:raw_chars])
        parts += [table for table in chunk["tables"] if table]
        evidence.append("\n".join(parts))
    for number, figure in enumerate(figures, start=1):
        evidence.append(f"[image-{number}] [Image Evidence: {Path(figure['path']).name}]")
    sections = [
        "### Instruction:\n"
        f"You are a {kind} RAG decision and scoring model. Evaluate the provided {interaction} and predict "
        "calibrated continuous probability scores in [0.00, 1.00] as a flat JSON object for the following "
        f"applicable criteria:\n{', '.join(criteria)}",
        f"### Question:\n{entry['question']}",
        "### Retrieved Evidence:\n" + "\n\n".join(evidence),
    ]
    if figures:
        sections.append(
            "### Multimodal Visual Evidence:\n"
            + "\n".join(f"- Image {n}: {Path(f['path']).name}" for n, f in enumerate(figures, start=1))
        )
    sections += [f"### Candidate Response to Evaluate:\n{relabel(entry['answer'])}", "### Evaluation Output:"]
    return "\n\n".join(sections) + "\n", [figure["path"] for figure in figures]


class Judge:
    """The judge model loaded once: backbone, processor, decision head and calibration curves."""

    def __init__(self, device: str = "mps") -> None:
        """Load the model from the Hugging Face cache, downloading it on first use (about 4.6 GB)."""
        import torch
        from huggingface_hub import snapshot_download
        from safetensors.torch import load_file
        from transformers import AutoModelForImageTextToText, AutoProcessor

        self.torch = torch
        directory = Path(snapshot_download(JUDGE, revision=JUDGE_REVISION, ignore_patterns=["adapter/*", "*.png"]))
        self.device = torch.device(device)
        self.processor = AutoProcessor.from_pretrained(directory)
        self.model = AutoModelForImageTextToText.from_pretrained(
            directory, dtype=torch.bfloat16, device_map={"": self.device}
        ).eval()
        self.criteria = json.loads((directory / "criteria.json").read_text())
        self.calibrators = json.loads((directory / "calibrators.json").read_text())
        self.head = torch.nn.Linear(self.model.config.text_config.hidden_size, len(self.criteria))
        self.head.load_state_dict(load_file(directory / "decision_head.safetensors"))
        self.head.to(self.device).eval()

    def tokens(self, prompt: str, images: list[str]) -> tuple[dict, int]:
        """The model inputs for a prompt and its images, and their length in tokens."""
        from PIL import Image

        pictures = []
        for path in images:
            with Image.open(ROOT / path) as source:
                picture = source.convert("RGB")
            picture.thumbnail((768, 768), Image.Resampling.LANCZOS)
            pictures.append(picture)
        content = [{"type": "image"} for _ in pictures] + [{"type": "text", "text": prompt}]
        text = self.processor.apply_chat_template(
            [{"role": "user", "content": content}], tokenize=False, add_generation_prompt=True, enable_thinking=False
        )
        batch = self.processor(text=[text], images=pictures or None, return_tensors="pt", add_special_tokens=False)
        return batch, int(batch["input_ids"].shape[-1])

    def score(self, batch: dict) -> dict[str, float]:
        """Every criterion's calibrated score for one prepared input."""
        with self.torch.inference_mode():
            hidden = self.model.model(**batch.to(self.device), use_cache=False).last_hidden_state
            values = self.head(hidden[:, -1, :].float()).sigmoid()[0].cpu().tolist()
        return {
            name: float(np.interp(value, *self.calibrators[name])) if name in self.calibrators else value
            for name, value in zip(self.criteria, values)
        }


def judge_entry(judge: Judge, entry: dict) -> dict:
    """Score one recorded answer, shortening the evidence when the input would pass the model's limit."""
    for raw_chars in [RAW_TEXT_CHARS, 500, 0]:
        prompt, images = build_prompt(entry, raw_chars)
        batch, length = judge.tokens(prompt, images)
        if length <= MAX_TOKENS:
            started = time.monotonic()
            scores = judge.score(batch)
            return {"scores": scores, "tokens": length, "raw_text_chars": raw_chars, "seconds": round(time.monotonic() - started, 2)}
    return {"scores": None, "tokens": length, "error": f"input is {length} tokens even without original text"}


def summary(rows: list[dict]) -> str:
    """Mean scores per question type, beside the code check of key facts and the retrieval hit rate."""
    lines = [f"{'type':<11} {'n':>3} {'hit':>5} {'facts':>6} " + " ".join(f"{name[:11]:>11}" for name in REPORTED)]
    for kind in sorted({row["type"] for row in rows}) + ["all"]:
        group = [row for row in rows if kind in ("all", row["type"]) and row.get("scores")]
        if not group:
            continue
        facts = [row["key_facts_found"] for row in group if row["key_facts_found"] is not None]
        cells = []
        for name in REPORTED:
            values = [row["scores"][name] for row in group if name in row["scores"]]
            cells.append(f"{np.mean(values):>11.2f}" if values else f"{'-':>11}")
        fact_cell = f"{np.mean(facts):>6.0%}" if facts else f"{'-':>6}"
        hit = np.mean([row["retrieval_hit"] for row in group])
        lines.append(f"{kind:<11} {len(group):>3} {hit:>5.0%} {fact_cell} " + " ".join(cells))
    return "\n".join(lines)


def main() -> None:
    """Score every recorded answer not yet judged, then print the summary."""
    parser = argparse.ArgumentParser(description="Score recorded answers with the local judge model.")
    parser.add_argument("answers", type=Path, help="a file written by evals/record_answers.py")
    parser.add_argument("--device", default="mps", help="mps (Apple GPU) or cpu")
    args = parser.parse_args()
    out = args.answers.with_name(args.answers.name.replace("answers-", "judged-"))
    judged = {json.loads(line)["id"]: json.loads(line) for line in out.read_text().splitlines()} if out.exists() else {}
    entries = [json.loads(line) for line in args.answers.read_text().splitlines() if line]
    todo = [entry for entry in entries if entry["id"] not in judged and not entry.get("error")]
    if todo:
        judge = Judge(args.device)
        for number, entry in enumerate(todo, start=1):
            row = {
                "id": entry["id"], "type": entry["type"], "retrieval_hit": entry["retrieval_hit"],
                "key_facts_found": key_facts_found(entry["answer"], entry["key_facts"] or []),
                "citations": entry["citations"],
            } | judge_entry(judge, entry)
            judged[entry["id"]] = row
            with out.open("a") as file:
                file.write(json.dumps(row) + "\n")
            correctness = row["scores"]["answer_correctness"] if row.get("scores") else None
            print(f"[{number}/{len(todo)}] {entry['id']}: {row['tokens']} tokens, correctness {correctness}")
    print(summary(list(judged.values())))


if __name__ == "__main__":
    main()
