"""Choose a component by checking spec cards, and score the choice on the golden set's selection questions.

Search finds passages; it cannot decide that 3 A beats 1.5 A. A selection
question ("5 V at 2.5 A from 24 V: LM317, TLV1117 or LM2596?") is arithmetic over
each part's ratings, so this prototype works in three steps:

1. **Spec cards.** Once per document, Gemini reads every chunk and fills a card
   with one entry per variant (input and output range, current, headroom,
   efficiency, temperature range), each value tagged with the chunk it came
   from. Cards are saved in ``part_cards.json`` with the prompt that made them
   and reused until the prompt or model changes.
2. **Needs.** Per question, Gemini turns the requirement into numbers (Vin,
   the output voltage or range asked for, current, temperatures, whether
   least heat matters).
3. **Checks.** Plain code (``check``) compares every variant with the need,
   says why each one fails, estimates its heat, and ranks what passes. A value
   a card lacks is reported as unverified, never passed.

Each selection question lists the parts a correct answer names
(``answer_parts``); the script reports how many questions it chose right. It
reads the chunk exports in ``exports/`` and calls Gemini only for cards or needs
that are not saved yet (5 cards, then one call per question); both are saved
in ``part_cards.json``, so a rerun makes no model calls and gives the same
choices. Before choosing, every card value is checked against the chunk it
cites (``verify_card``).

Usage:
    python -m evals.experiments.select_parts
"""

from __future__ import annotations

import hashlib
import json
import re
import time
from dataclasses import dataclass
from pathlib import Path

from langchain_core.messages import HumanMessage

from config.settings import GEMINI_API_KEY, GENERATION_MODEL, GENERATION_PROVIDER
from evals.shared.corpus_search import mentioned_documents
from evals.shared.rate_limit import wait_for_next_call
from evals.dataset import load_questions
from src.models.llm import ChosenModel, create_llm

ROOT = Path(__file__).resolve().parents[2]
CARDS_FILE = Path(__file__).with_name("part_cards.json")
# The documents that describe selectable parts; the application note describes a design method.
PART_DOCUMENTS = ["lm317", "tlv1117", "lm2596", "lm555", "ne555"]

CARD_PROMPT = """From the datasheet chunks below, fill this JSON spec card for choosing the part. Use only values the chunks state, and null when they do not. Give one entry per version with different electrical ratings (for example NE555, SA555 and SE555, or the 3.3 V, 5 V and adjustable versions), named with its part number as the datasheet prints it (LM317, TLV1117-33). Package and ordering codes of the same version (such as T, S, SX or DCY suffixes) are one entry, not several. Give each value's chunk id in "evidence".

{{"part": str, "kind": "linear regulator" | "switching regulator" | "timer" | "other",
  "variants": [{{"name": str,
     "vin_min_v": num|null, "vin_max_v": num|null,
     "vout_min_v": num|null, "vout_max_v": num|null,
     "iout_max_a": num|null,
     "headroom_v": num|null,
     "efficiency_pct": num|null, "efficiency_conditions": str|null,
     "temp_min_c": num|null, "temp_max_c": num|null}}],
  "evidence": {{"<variant name>.<field>": <chunk id>}}}}

headroom_v is the least Vin - Vout that keeps the output in regulation (dropout) at rated current; temperatures are the recommended operating range. Reply with the JSON only.

Chunks:
{chunks}"""

NEED_PROMPT = """Turn this component question into JSON. Use null for anything the question does not ask.
{{"kind": "regulator" | "timer" | null, "vin_v": num|null, "vout_min_v": num|null, "vout_max_v": num|null,
  "iout_a": num|null, "temp_min_c": num|null, "temp_max_c": num|null, "prefer": "least heat" | null}}
vout_min_v and vout_max_v are the output range the part must cover; for one output voltage give it as both.
Reply with the JSON only.

Question: {question}"""


def _ask(model: ChosenModel, prompt: str) -> dict:
    """Send one prompt and parse the JSON reply, paced for the free tier."""
    started = time.monotonic()
    text = model.client.invoke([HumanMessage(prompt)]).text
    wait_for_next_call(started)
    return json.loads(re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE))


def _model() -> ChosenModel:
    """The Gemini client the cards and needs are made with (temperature 0)."""
    return create_llm(GENERATION_PROVIDER, GENERATION_MODEL, GEMINI_API_KEY, temperature=0, max_tokens=4000)


def _saved() -> dict:
    """What ``part_cards.json`` holds: the cards and the needs, each with the prompt and model that made them."""
    return json.loads(CARDS_FILE.read_text()) if CARDS_FILE.exists() else {}


def _save(saved: dict) -> None:
    """Write ``part_cards.json`` back."""
    CARDS_FILE.write_text(json.dumps(saved, indent=2, ensure_ascii=False) + "\n")


def _card_input(document: str) -> str:
    """The text a document's card is made from: every chunk's summary and original text, labelled by chunk id."""
    chunks = json.loads((ROOT / "exports" / f"{document}.json").read_text())["chunks"]
    return "\n\n".join(f"[chunk {c['chunk_id']}]\n{c['summary']}\n{c['raw_text']}" for c in chunks)


def load_cards() -> list[dict]:
    """Every document's spec card, made with Gemini only when it is missing or its inputs changed.

    A card is reused while the prompt, the model and a fingerprint of its
    document's text (``source_sha256``) are unchanged, so correcting one
    datasheet's chunks rebuilds only that card.
    """
    saved = _saved()
    current = saved.get("prompt") == CARD_PROMPT and saved.get("model") == GENERATION_MODEL
    by_document = {card["document"]: card for card in saved.get("cards", [])} if current else {}
    model = None
    cards = []
    for document in PART_DOCUMENTS:
        text = _card_input(document)
        fingerprint = hashlib.sha256(text.encode()).hexdigest()
        card = by_document.get(document)
        if card is None or card.get("source_sha256") != fingerprint:
            model = model or _model()
            card = _ask(model, CARD_PROMPT.format(chunks=text)) | {"document": document, "source_sha256": fingerprint}
        cards.append(card)
    kept = {key: saved[key] for key in ("need_prompt", "needs") if current and key in saved}
    _save({"model": GENERATION_MODEL, "prompt": CARD_PROMPT, "cards": cards} | kept)
    return cards


def load_needs(questions: list[dict]) -> dict[str, dict]:
    """Each question's need, asking Gemini only for questions whose text or prompt changed since it was saved.

    Saving the needs makes a rerun give the same choices without calling the model.

    Returns:
        ``{question_id: need}``.
    """
    saved = _saved()
    stored = saved.get("needs", {}) if saved.get("need_prompt") == NEED_PROMPT else {}
    model = None
    for question in questions:
        entry = stored.get(question["id"])
        if entry and entry["question"] == question["question"]:
            continue
        model = model or _model()
        stored[question["id"]] = {
            "question": question["question"],
            "need": _ask(model, NEED_PROMPT.format(question=question["question"])),
        }
    _save(saved | {"need_prompt": NEED_PROMPT, "needs": stored})
    return {question_id: entry["need"] for question_id, entry in stored.items()}


FIELDS = [
    "vin_min_v", "vin_max_v", "vout_min_v", "vout_max_v", "iout_max_a",
    "headroom_v", "efficiency_pct", "temp_min_c", "temp_max_c",
]


def _number_forms(field: str, value: float) -> set[str]:
    """Ways a datasheet may print ``value``: ``40``/``40.0``, a current in mA, a minus sign as - or −."""
    numbers = {value} | ({value * 1000} if field == "iout_max_a" else set())
    forms = set()
    for number in numbers:
        text = f"{number:g}"
        forms |= {text, text.replace("-", "−"), text.replace("-", "–")}
    return forms


def cited_chunk(reference: object) -> int | None:
    """The chunk id a card cites, whether written ``5``, ``"5"`` or ``"chunk 5"``."""
    match = re.search(r"\d+", str(reference)) if reference is not None else None
    return int(match.group()) if match else None


def verify_card(card: dict, chunks: dict[int, str]) -> list[tuple[str, str, object, str]]:
    """Check every stated value of a card against the chunk it cites.

    Args:
        card: One spec card.
        chunks: The document's chunk text (summary, original text and tables) by chunk id.

    Returns:
        ``(variant, field, value, finding)`` for each stated value, where the
        finding is ``in cited chunk``, ``elsewhere in the datasheet`` (the cited
        chunk is wrong but the value is printed), ``not printed`` (the value
        appears nowhere, so it was inferred or invented) or ``no citation``.
    """
    findings = []
    everything = "\n".join(chunks.values())
    for variant in card["variants"]:
        for field in FIELDS:
            value = variant.get(field)
            if value is None:
                continue
            forms = _number_forms(field, float(value))
            chunk = cited_chunk(card.get("evidence", {}).get(f"{variant['name']}.{field}"))
            if chunk is None:
                finding = "no citation"
            elif any(form in chunks.get(chunk, "") for form in forms):
                finding = "in cited chunk"
            elif any(form in everything for form in forms):
                finding = "elsewhere in the datasheet"
            else:
                finding = "not printed"
            findings.append((variant["name"], field, value, finding))
    return findings


def document_text(document: str) -> dict[int, str]:
    """Each chunk's summary, original text and tables, by chunk id, from ``exports/<document>.json``."""
    chunks = json.loads((ROOT / "exports" / f"{document}.json").read_text())["chunks"]
    return {c["chunk_id"]: "\n".join([c["summary"], c["raw_text"], *c["tables_html"]]) for c in chunks}


@dataclass(frozen=True)
class Verdict:
    """How one variant measures up to a need.

    Attributes:
        name: The variant's name on its card.
        passes: True when every asked value is known and within its rating.
        reasons: Why it fails, or which values the card lacks ("unverified").
        heat_w: Estimated power lost as heat in watts, when the need gives
            Vin, one output voltage and current: (Vin - Vout) x I for a
            linear regulator, output power x (1 / efficiency - 1) for a
            switching one.
        heat_basis: For a switching regulator, the conditions its efficiency
            was measured at, which may differ from the need's (the LM2596's
            efficiencies are all at 3 A); None otherwise.
    """

    name: str
    passes: bool
    reasons: list[str]
    heat_w: float | None
    heat_basis: str | None = None


def check(variant: dict, kind: str, need: dict) -> Verdict | None:
    """Compare one variant with a need; None when it is the wrong kind of part altogether."""
    if need.get("kind") == "timer" and kind != "timer" or need.get("kind") == "regulator" and "regulator" not in kind:
        return None
    vin, iout = need.get("vin_v"), need.get("iout_a")
    vout_low, vout_high = need.get("vout_min_v"), need.get("vout_max_v")
    above = lambda asked, rated: asked > rated  # noqa: E731
    below = lambda asked, rated: asked < rated  # noqa: E731
    # (asked value, card field, failing comparison, reason, whether the card must state it).
    # Minimum voltages need not be stated: the headroom check covers a regulator's input minimum.
    limits = [
        (vin, "vin_max_v", above, "Vin {asked} V above its {rated} V maximum", True),
        (vin, "vin_min_v", below, "Vin {asked} V below its {rated} V minimum", False),
        (vout_high, "vout_max_v", above, "Vout {asked} V above its {rated} V maximum", True),
        (vout_low, "vout_min_v", below, "Vout {asked} V below its {rated} V minimum", False),
        (iout, "iout_max_a", above, "{asked} A above its {rated} A maximum", True),
        (need.get("temp_min_c"), "temp_min_c", below, "rated only down to {rated} °C", True),
        (need.get("temp_max_c"), "temp_max_c", above, "rated only up to {rated} °C", True),
    ]
    reasons, unknown = [], []
    for asked, field, fails, reason, required in limits:
        if asked is None:
            continue
        rated = variant[field]
        if rated is None:
            if required:
                unknown.append(field)
        elif fails(asked, rated):
            reasons.append(reason.format(asked=asked, rated=rated))
    if vin is not None and vout_high is not None and kind == "linear regulator":
        headroom = variant["headroom_v"]
        fixed = variant["vout_min_v"] is not None and variant["vout_min_v"] == variant["vout_max_v"]
        if headroom is None and fixed and variant["vin_min_v"] is not None:
            # A fixed-output part's least recommended input, less its output, is the headroom it needs.
            headroom = round(variant["vin_min_v"] - variant["vout_max_v"], 3)
        if headroom is None:
            unknown.append("headroom_v")
        # The highest output asked for leaves the least headroom.
        elif vin - vout_high < headroom:
            reasons.append(f"only {vin - vout_high:.2f} V of headroom, needs {headroom} V")
    if not reasons and unknown:
        reasons.append("unverified: the card lacks " + ", ".join(unknown))
    heat, basis = None, None
    # Heat needs one output voltage; across a range it depends on where the output is set.
    if vin is not None and vout_low is not None and vout_low == vout_high and iout is not None:
        if kind == "linear regulator":
            heat = (vin - vout_low) * iout
        elif variant.get("efficiency_pct"):
            heat = vout_low * iout * (100 / variant["efficiency_pct"] - 1)
            basis = variant.get("efficiency_conditions") or "conditions not stated"
    return Verdict(variant["name"], not reasons, reasons, heat, basis)


def full_name(card: dict, variant: dict) -> str:
    """The variant's name with its part number, since datasheets often name variants alone ("5-V Version")."""
    part, name = card["part"], variant["name"]
    return name if part.lower() in name.lower() else f"{part} {name}"


def choose(cards: list[dict], need: dict, named: set[str]) -> list[Verdict]:
    """Every relevant variant's verdict, passing ones first and the coolest first when least heat matters.

    Args:
        cards: The spec cards.
        need: The question's need (``NEED_PROMPT``'s JSON).
        named: Documents the question names; when there are any, only their parts are candidates.
    """
    verdicts = [
        verdict
        for card in cards if not named or card["document"] in named
        for variant in card["variants"]
        if (verdict := check(variant | {"name": full_name(card, variant)}, card["kind"], need)) is not None
    ]
    heat_first = need.get("prefer") == "least heat"
    return sorted(verdicts, key=lambda v: (not v.passes, v.heat_w if heat_first and v.heat_w is not None else 0))


def chosen_parts(verdicts: list[Verdict], need: dict) -> list[str]:
    """The answer: the coolest passing variant when least heat is asked, otherwise every passing variant."""
    passing = [verdict.name for verdict in verdicts if verdict.passes]
    return passing[:1] if need.get("prefer") == "least heat" else passing


def is_right(chosen: list[str], expected: list[str]) -> bool:
    """True when every expected part is chosen and every choice is one of them (``LM2596-5.0`` counts as ``LM2596``)."""
    matches = lambda name, part: part.lower() in name.lower()  # noqa: E731
    return bool(chosen) and all(any(matches(c, e) for c in chosen) for e in expected) and all(
        any(matches(c, e) for e in expected) for c in chosen
    )


def main() -> None:
    """Load or make the cards, choose parts for every selection question, and print each decision."""
    cards = load_cards()
    counts: dict[str, int] = {}
    for card in cards:
        for variant, field, value, finding in verify_card(card, document_text(card["document"])):
            counts[finding] = counts.get(finding, 0) + 1
            if finding != "in cited chunk":
                print(f"  card check: {variant} {field} = {value}: {finding}")
    print(f"Card values: {counts}")
    questions = [q for q in load_questions() if q["type"] == "selection"]
    needs = load_needs(questions)
    right = 0
    for question in questions:
        need = needs[question["id"]]
        named = mentioned_documents(question["question"], set(PART_DOCUMENTS))
        verdicts = choose(cards, need, named)
        chosen = chosen_parts(verdicts, need)
        correct = is_right(chosen, question["answer_parts"])
        right += correct
        print(f"\n{question['id']}: {question['question']}\n  need: {need}")
        for verdict in verdicts:
            heat = f"  ~{verdict.heat_w:.1f} W" if verdict.heat_w is not None else ""
            heat += f" (efficiency measured at {verdict.heat_basis})" if verdict.heat_basis else ""
            print(f"  {'pass' if verdict.passes else 'fail'}  {verdict.name:<22} {'; '.join(verdict.reasons)}{heat}")
        print(f"  chose {chosen}, expected {question['answer_parts']}: {'right' if correct else 'WRONG'}")
    print(f"\nRight on {right} of {len(questions)} selection questions.")


if __name__ == "__main__":
    main()
