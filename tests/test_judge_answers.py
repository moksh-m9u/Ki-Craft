"""Tests for the prompt building and key-fact check in ``evals/judge_answers.py`` (no model loaded)."""

from __future__ import annotations

from evals.judge_answers import build_prompt, key_facts_found, relabel

ENTRY = {
    "question": "What output current does the LM317 support?",
    "answer": "Up to 1.5 A [C1], as the curve shows [IMG1].",
    "chunks": [
        {"source": "lm317", "summary": "Features of the LM317.", "raw_text": "Output current: 1.5A", "tables": ["| a | b |"]},
        {"source": "tlv1117", "summary": "Same text", "raw_text": "Same text", "tables": []},
    ],
    "figures": [{"label": "IMG1", "chunk": "C1", "path": "/tmp/lm317_c1_img0.jpg"}],
}


def test_key_facts_ignore_spacing_and_case() -> None:
    assert key_facts_found("Range 1.25V to 37 v", ["1.25 V", "37 V"]) == 1.0
    assert key_facts_found("Range 1.25 V only", ["1.25 V", "37 V"]) == 0.5
    assert key_facts_found("Not stated.", []) is None


def test_key_facts_read_latex_and_number_words() -> None:
    answer = r"Place it within six inches; use $0.1\mu\text{F}$ and expect $1.9\text{ V}$."
    assert key_facts_found(answer, ["6 inches", "0.1 uF", "1.9 V"]) == 1.0


def test_relabel_renames_our_labels_to_the_judges() -> None:
    assert relabel("See [C1, C12] and [IMG2].") == "See [ref-1, ref-12] and [image-2]."
    assert relabel("CIC12 and C1x stay") == "CIC12 and C1x stay"


def test_prompt_follows_the_training_layout_with_images_last() -> None:
    prompt, images = build_prompt(ENTRY)
    assert prompt.startswith("### Instruction:\nYou are a multimodal RAG decision and scoring model.")
    assert "[ref-1] Document: lm317\nFeatures of the LM317.\nOutput current: 1.5A\n| a | b |" in prompt
    assert "[ref-2] Document: tlv1117\nSame text\n\n" in prompt
    assert "[image-1] [Image Evidence: lm317_c1_img0.jpg]" in prompt
    assert "Up to 1.5 A [ref-1], as the curve shows [image-1]." in prompt
    assert prompt.endswith("### Evaluation Output:\n")
    assert images == ["/tmp/lm317_c1_img0.jpg"]


def test_text_only_prompt_and_dropping_original_text() -> None:
    prompt, images = build_prompt(ENTRY | {"figures": []}, raw_chars=0)
    assert "text-based RAG decision" in prompt and "visual_grounding" not in prompt
    assert "Output current: 1.5A" not in prompt and images == []
