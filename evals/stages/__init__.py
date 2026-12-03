"""The stages ``evals/pipeline.py`` runs in order, each reading and writing files in one results folder.

``retrieval`` and ``answers`` run the system and record what it did; ``grade``
scores those records (``evals/graders/``); ``report`` summarises the grades
and compares them with a baseline. ``results_folder`` names a configuration's folder and
keeps its manifest.
"""
