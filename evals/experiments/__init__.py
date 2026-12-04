"""One-off studies behind design decisions, outside the pipeline.

``compare_retrieval`` compared search methods and query variants (it chose
hybrid search) with the in-memory search in ``evals/shared/corpus_search.py``,
which the pipeline also uses; ``select_parts`` is the spec-card
prototype for the selection questions. Their saved inputs and results sit
beside them, and the website's evaluation page is built from them.
"""
