"""Tests for the spec-card checks in ``evals/experiments/select_parts.py`` (no model, no network)."""

from __future__ import annotations

from evals.experiments.select_parts import check, choose, chosen_parts, full_name, is_right, verify_card

LINEAR = {
    "name": "LM317", "vin_min_v": None, "vin_max_v": 40, "vout_min_v": 1.25, "vout_max_v": 37,
    "iout_max_a": 1.5, "headroom_v": 3, "efficiency_pct": None, "temp_min_c": 0, "temp_max_c": 125,
}
SWITCHER = {
    "name": "LM2596-5.0", "vin_min_v": 4.5, "vin_max_v": 40, "vout_min_v": 4.75, "vout_max_v": 5.25,
    "iout_max_a": 3, "headroom_v": None, "efficiency_pct": 80, "temp_min_c": -40, "temp_max_c": 125,
}
NEED = {"kind": "regulator", "vin_v": 12, "vout_min_v": 5, "vout_max_v": 5, "iout_a": 1, "temp_min_c": None, "temp_max_c": None, "prefer": None}


def test_linear_regulator_within_ratings_passes_and_heat_is_the_dropped_voltage_times_current() -> None:
    verdict = check(LINEAR, "linear regulator", NEED)
    assert verdict is not None and verdict.passes
    assert verdict.heat_w == 7.0


def test_switching_heat_comes_from_efficiency() -> None:
    verdict = check(SWITCHER, "switching regulator", NEED)
    assert verdict is not None and verdict.passes
    assert abs(verdict.heat_w - 1.25) < 1e-9


def test_each_exceeded_rating_is_a_reason() -> None:
    need = NEED | {"vin_v": 45, "iout_a": 2}
    reasons = check(LINEAR, "linear regulator", need).reasons
    assert any("45 V above" in r for r in reasons) and any("2 A above" in r for r in reasons)


def test_too_little_headroom_fails_a_linear_regulator() -> None:
    verdict = check(LINEAR, "linear regulator", NEED | {"vin_v": 5, "vout_min_v": 3.3, "vout_max_v": 3.3})
    assert not verdict.passes and "headroom" in verdict.reasons[0]


def test_fixed_output_variant_fails_a_voltage_below_its_range() -> None:
    assert not check(SWITCHER, "switching regulator", NEED | {"vout_min_v": 3.3, "vout_max_v": 3.3}).passes


def test_a_missing_value_is_unverified_not_a_pass() -> None:
    verdict = check(LINEAR | {"iout_max_a": None}, "linear regulator", NEED)
    assert not verdict.passes and verdict.reasons == ["unverified: the card lacks iout_max_a"]


def test_wrong_kind_is_left_out() -> None:
    assert check(LINEAR, "linear regulator", NEED | {"kind": "timer"}) is None


def test_least_heat_chooses_the_coolest_passing_part() -> None:
    cards = [
        {"part": "LM317", "document": "lm317", "kind": "linear regulator", "variants": [LINEAR]},
        {"part": "LM2596", "document": "lm2596", "kind": "switching regulator", "variants": [SWITCHER]},
    ]
    need = NEED | {"prefer": "least heat"}
    assert chosen_parts(choose(cards, need, set()), need) == ["LM2596-5.0"]
    assert chosen_parts(choose(cards, NEED, {"lm317"}), NEED) == ["LM317"]


def test_is_right_matches_variants_to_parts_both_ways() -> None:
    assert is_right(["LM2596-5.0", "LM2596-ADJ"], ["LM2596"])
    assert not is_right(["LM2596-5.0", "LM317"], ["LM2596"])
    assert not is_right([], ["SE555"])


def test_fixed_output_headroom_comes_from_its_least_recommended_input() -> None:
    fixed = LINEAR | {"name": "TLV1117-33", "vin_min_v": 4.7, "vout_min_v": 3.3, "vout_max_v": 3.3, "headroom_v": None}
    assert check(fixed, "linear regulator", NEED | {"vin_v": 5, "vout_min_v": 3.3, "vout_max_v": 3.3, "iout_a": 0.5}).passes
    reasons = check(fixed, "linear regulator", NEED | {"vin_v": 4.5, "vout_min_v": 3.3, "vout_max_v": 3.3}).reasons
    assert any("needs 1.4 V" in reason for reason in reasons)


def test_card_values_are_checked_against_their_cited_chunk() -> None:
    card = {"variants": [LINEAR | {"name": "LM317"}], "evidence": {"LM317.iout_max_a": "chunk 1", "LM317.vin_max_v": 2}}
    chunks = {1: "Output current: 1500 mA", 2: "Absolute maximum ratings", 3: "Input voltage up to 40 V"}
    findings = {field: finding for _, field, _, finding in verify_card(card, chunks)}
    assert findings["iout_max_a"] == "in cited chunk"
    assert findings["vin_max_v"] == "elsewhere in the datasheet"
    assert findings["headroom_v"] == "no citation"


def test_a_variant_named_without_its_part_gets_the_part_number() -> None:
    card = {"part": "LM2596", "document": "lm2596", "kind": "switching regulator", "variants": [SWITCHER | {"name": "5-V Version"}]}
    assert full_name(card, card["variants"][0]) == "LM2596 5-V Version"
    assert full_name(card, SWITCHER) == "LM2596-5.0"
    assert chosen_parts(choose([card], NEED, set()), NEED) == ["LM2596 5-V Version"]


def test_an_output_range_must_be_covered_at_both_ends() -> None:
    need = NEED | {"vin_v": None, "vout_min_v": 1.25, "vout_max_v": 30, "iout_a": 1}
    assert check(LINEAR | {"vout_min_v": 1.25, "vout_max_v": 37}, "linear regulator", need).passes
    reasons = check(LINEAR | {"vout_min_v": 2.0, "vout_max_v": 37}, "linear regulator", need).reasons
    assert reasons == ["Vout 1.25 V below its 2.0 V minimum"]


def test_switching_heat_says_where_its_efficiency_was_measured() -> None:
    verdict = check(SWITCHER | {"efficiency_conditions": "Vin = 12 V, I_load = 3A"}, "switching regulator", NEED)
    assert verdict.heat_basis == "Vin = 12 V, I_load = 3A"
    assert check(LINEAR, "linear regulator", NEED).heat_basis is None
