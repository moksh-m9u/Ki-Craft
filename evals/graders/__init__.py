"""Graders: everything that turns a recorded run into scores.

Two kinds, kept apart so a score always says who gave it:

* ``code/``: rules written as code (retrieval hits, key facts, figures sent).
  They are free and give the same result on every run.
* ``model/``: an LLM judge for what code cannot check (does the answer agree
  with the reference?). It can be wrong, so its grades are compared with the
  key-fact check and the disagreements are read by a person.

The third judge is the owner, whose review of the golden set (``dataset/``)
is the ground truth both are measured against.
"""
