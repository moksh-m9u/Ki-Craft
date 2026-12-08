"""Export the two authored datasets for the frontend's question inspector.

The browser needs question text and review evidence, so this snapshot carries
PDF and chunk locators while omitting database UUIDs. Rebuild it after editing
the datasets with `python -m evals.publish_golden_sets`.
"""

from __future__ import annotations

import json
from pathlib import Path

from evals.dataset import GOLDEN_SET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend/src/features/golden-sets/golden-sets.json"


def _question(entry: dict) -> dict:
    """Normalize source locators from either dataset version for the inspector."""
    if "evidence" in entry:
        evidence = entry["evidence"]
    elif "sources" in entry:
        evidence = entry["sources"]
    else:
        evidence = [{
            "document": entry["document"],
            "pages": entry["pages"],
            "chunk_ids": entry["relevant_chunk_ids"],
        }]
    return {
        "id": entry["id"],
        "document": entry["document"],
        "type": entry["type"],
        "case": entry.get("case"),
        "question": entry["question"],
        "answer": entry["expected_answer"],
        "facts": entry["key_facts"],
        "reviewed": entry["reviewed"],
        "notes": entry.get("notes"),
        "answerParts": entry.get("answer_parts", []),
        "evidenceRule": (
            "all_chunks" if entry.get("needs_all")
            else "each_item" if "evidence" in entry or "sources" in entry
            else "any_chunk"
        ),
        "evidence": [
            {
                "document": item["document"],
                "pages": item["pages"],
                "chunks": item["chunk_ids"],
                "locator": item.get("locator"),
                "figures": [Path(path).name for path in item.get("figure_paths", [])],
                "ingestionGap": item.get("ingestion_gap", False),
            }
            for item in evidence
        ],
    }


def main() -> None:
    """Write the two dataset versions and their displayable question records."""
    datasets = []
    for path in (GOLDEN_SET, GOLDEN_SET.with_name("golden_set_expanded.json")):
        source = json.loads(path.read_text(encoding="utf-8"))
        datasets.append({
            "version": source["version"],
            "questions": [_question(question) for question in source["questions"]],
        })
    OUT.write_text(json.dumps(datasets, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)} ({sum(len(d['questions']) for d in datasets)} questions)")


if __name__ == "__main__":
    main()
