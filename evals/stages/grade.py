"""Stage ``grade``: score a run's records with the code graders and the model judge, kept apart.

It reads the run's ``retrieval.jsonl`` and ``answers.jsonl`` (either may be
missing) and the golden set as it is now, so a corrected reference applies
to every run, and writes one line per question to ``grades.jsonl``:

* ``code``: every score a rule in code gives (``evals/graders/code/``):
  ``final_hit``, ``pool_hit``, ``rank`` and ``own_document`` from the
  retrieval stage; ``answer_retrieval_hit`` (the chunks the answer was given
  hold the evidence), ``key_facts_found`` and ``figure_sent`` from the
  answers stage. A score whose record is missing is None.
* ``model``: the judge's grade (``evals/graders/model/answer_judge.py``), or
  None when the question has no answer.
* ``judge_agrees_with_key_facts``: where the key-fact check is decisive (all
  facts found, or none), whether the judge said the same. A disagreement
  means one of the two is wrong, and a person reads it to find out which.

Records made for an older wording of a question, and answers that failed,
are left out and listed. Code scores are recomputed every time, since they
cost nothing; a saved model grade is reused while its ``prompt_hash`` (the
exact prompt and judge) is unchanged, so MLX loads only when something new
needs judging.
"""

from __future__ import annotations

from evals.graders.code.key_facts import key_facts_found
from evals.graders.code.retrieval import ChunkMatch, figure_sent, ingestion_gap, required_figures_sent, score_question
from evals.graders.model.answer_judge import AnswerJudge, prompt_hash
from evals.stages.results_folder import ResultsFolder, read_lines, record_stage, write_lines
from src.retrieval.prompt import says_not_stated


def agrees(grade: str | None, facts: float | None) -> bool | None:
    """Whether a judge's grade matches the key-fact check: all facts found means correct, none means incorrect.

    Returns None when the check has nothing to say (a "not stated" question,
    or some but not all facts found, where "partial" and "correct" are both
    defensible).
    """
    if facts is None or 0 < facts < 1:
        return None
    return grade == ("correct" if facts == 1 else "incorrect")


def _identities(items: list[list]) -> list[ChunkMatch]:
    """Read JSON arrays as chunk identities, with an optional document position."""
    return [tuple(item) for item in items]


def code_scores(question: dict, retrieved: dict | None, answer: dict | None) -> dict:
    """Every code grader's score for one question; a score whose record is missing is None."""
    scores = dict.fromkeys(
        ["final_hit", "pool_hit", "rank", "own_document", "answer_retrieval_hit", "key_facts_found", "figure_sent"]
    )
    if retrieved:
        score = score_question(question, _identities(retrieved["final"]), _identities(retrieved["pool"]))
        scores.update(final_hit=score.final_hit, pool_hit=score.pool_hit, rank=score.rank, own_document=score.own_document)
    if answer:
        chunks = answer["chunks"]
        figures = answer["figures"]
        if "evidence" in question:
            found = [(chunk["record_id"], chunk["source"], chunk["chunk_id"]) for chunk in chunks]
            sent = required_figures_sent(question, chunks, (figure["path"] for figure in figures))
        else:
            found = [(chunk["record_id"], chunk["source"]) for chunk in chunks]
            sent = figure_sent(question["type"], chunks, figures, set(question["relevant_record_ids"]))
        scores.update(
            answer_retrieval_hit=score_question(question, found, []).final_hit,
            key_facts_found=key_facts_found(answer["answer"], question.get("key_facts") or []),
            figure_sent=sent,
        )
        if ingestion_gap(question):
            scores["reported_missing_evidence"] = says_not_stated(answer["answer"])
    return scores


def _current(records: dict[str, dict], golden: dict[str, dict], name: str) -> dict[str, dict]:
    """The records that answer the golden set's current wording without error; the others are listed."""
    current, outdated = {}, []
    for record_id, record in records.items():
        if record.get("error") or record_id not in golden:
            continue
        if record["question"] != golden[record_id]["question"]:
            outdated.append(record_id)
            continue
        current[record_id] = record
    if outdated:
        print(f"grade: left out {len(outdated)} {name} for an older wording ({', '.join(outdated)}); run that stage again.")
    return current


def run_grade(results: ResultsFolder, questions: list[dict], judge: AnswerJudge | None = None) -> list[dict]:
    """Grade every question the run has a current record for, write ``grades.jsonl``, and return the rows.

    Args:
        results: The results folder whose records to grade.
        questions: The golden set's questions, in order.
        judge: The model judge; a new ``AnswerJudge`` when None (tests pass a fake).
    """
    golden = {question["id"]: question for question in questions}
    retrieval = _current(read_lines(results.path("retrieval.jsonl")), golden, "retrieval records")
    answers = _current(read_lines(results.path("answers.jsonl")), golden, "answers")
    saved = read_lines(results.path("grades.jsonl"))
    judge = judge or AnswerJudge()
    rows, judged = [], 0
    for question in questions:
        qid = question["id"]
        if qid not in retrieval and qid not in answers:
            continue
        code = code_scores(question, retrieval.get(qid), answers.get(qid))
        model = None
        if qid in answers:
            entry = question | {"answer": answers[qid]["answer"]}
            model = (saved.get(qid) or {}).get("model")
            if not model or model["prompt_hash"] != prompt_hash(entry):
                model = judge.grade(entry)
                judged += 1
                print(f"grade: judged {qid}: {model['grade']}")
        rows.append({
            "id": qid, "type": question["type"], "document": question["document"], "code": code, "model": model,
            "judge_agrees_with_key_facts": agrees(model["grade"], code["key_facts_found"]) if model else None,
        })
        if "case" in question:
            rows[-1].update(case=question["case"], ingestion_gap=ingestion_gap(question))
    write_lines(results.path("grades.jsonl"), rows)
    record_stage(results, "grade", graded=len(rows), newly_judged=judged)
    print(f"grade: {len(rows)} questions graded, {judged} judged anew.")
    return rows
