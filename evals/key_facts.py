"""Check in code whether an answer states the golden set's key facts.

Each golden-set question lists the values a correct answer must contain
(``key_facts``, such as ``1.25 V`` or ``59.6``). ``key_facts_found`` reports
the share the answer states, after ``normalise`` has reduced both to a form
where equal values compare equal (LaTeX, number words, units and spacing),
and only as whole values, so ``24`` does not count inside ``240``. It needs
no model, so it is free and gives the same result every run; the model
grader in ``grade_answers.py`` runs beside it and their disagreements are
read by a person.
"""

from __future__ import annotations

import re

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


def _contains(text: str, fact: str) -> bool:
    """Whether normalised ``text`` contains normalised ``fact`` as a whole value.

    A fact that starts or ends with a digit must not run into more digits, so
    ``24`` does not match ``240``, ``1uf`` does not match ``0.1uf`` and ``1000``
    does not match ``21000``.
    """
    before = r"(?<![\d.])" if fact[:1].isdigit() else ""
    after = r"(?![\d])" if fact[-1:].isdigit() else ""
    return re.search(before + re.escape(fact) + after, text) is not None


def key_facts_found(answer: str, facts: list[str]) -> float | None:
    """The share of key facts the answer contains as whole values, or None when the question has none (not stated)."""
    if not facts:
        return None
    text = normalise(answer)
    return sum(_contains(text, normalise(fact)) for fact in facts) / len(facts)
