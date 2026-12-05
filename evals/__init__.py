"""Evaluation of the query path against the golden set.

The folders follow the order the pipeline takes and who does the judging:

* ``dataset/``: the golden set, labelled and reviewed by a person (human labels);
* ``stages/``: the stages ``pipeline.py`` runs, writing one folder per configuration in ``results/``;
* ``graders/code/``: checks written as code (same result every run, no cost);
* ``graders/model/``: the checks an LLM judge makes, read against the code checks;
* ``experiments/``: one-off studies that chose the current design, outside the pipeline;
* ``shared/``: the searches the pipeline runs, statistics and pacing several of them use.

``README.md`` in this folder is the guide.
"""
