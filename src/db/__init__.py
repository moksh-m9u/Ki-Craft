"""Postgres package: the tables, the connection, and whole-document reads and writes.

``schema.py`` describes the tables, ``connection.py`` opens the database,
``chunks.py`` holds the shared SELECT that turns stored rows into ``Chunk``
objects, ``store.py`` reads and writes one document's rows, ``browse.py``
lists documents and a document's chunks, and ``quota.py`` keeps each user's
daily token budget. The migrations in
``migrations/`` create the tables. Import from the modules directly; this
file only marks the folder as a package.
"""
