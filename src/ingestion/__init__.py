"""Offline package: PDF to chunks, summaries and Postgres rows.

``extract.py`` partitions the PDF, ``chunking.py`` groups elements by title,
``summarise.py`` writes a summary per chunk, ``export.py`` saves the JSON export
and ``pipeline.py`` runs the steps and writes the store. Import from those
modules directly; this file only marks the folder as a package.
"""
