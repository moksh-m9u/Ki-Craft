"""Ingest PDFs, or existing chunk exports, into Postgres.

A PDF goes through :func:`src.ingestion.pipeline.run_complete_ingestion_pipeline`:
figures go to ``<images>``, the chunk export (which names those files) to
``<exports>/<pdf name>.json``, and the chunks to the database at
``DATABASE_URL_DIRECT``. A PDF whose export already exists, or that the
database already holds, is skipped, so an interrupted batch can be re-run
with the same command.

A ``.json`` export goes through :func:`src.ingestion.pipeline.store_export`:
its summaries are embedded as they are, with no summary model. It is skipped
if the database already holds that document, unless ``--replace`` is given:
then the document's old chunks are replaced, after the new summaries have
been embedded. Its figure files must already be where the export says. This is also how a new database is filled:
``alembic upgrade head``, then ``python -m scripts.ingest exports/*.json``.

A file that fails is logged and the batch moves on; nothing of it is stored.

For one document, ``--name``, ``--maker`` and ``--literature`` record what
people call it (``documents.name``, ``maker``, ``literature``), which the site
shows. They are kept in the export's ``document`` object as well as the
database, so a database filled from ``exports/`` alone shows the same names.
For a PDF they are written into its new export; for an export they replace
the values it holds and are saved back into it. A field no one ever gave is
null, and the site shows the file name.

Usage:
    python -m scripts.ingest data/ne555.pdf
    python -m scripts.ingest data/
    python -m scripts.ingest data/ne555.pdf --images /tmp/images --exports /tmp/json
    python -m scripts.ingest exports/ne555.json
    python -m scripts.ingest exports/lm317.json exports/AN699.json --replace
    python -m scripts.ingest data/lm7805.pdf --name LM7805 --maker "Texas Instruments" --literature SLVS056Q

PDFs need the local summary server running (``python -m mlx_vlm.server``);
it is checked before the first PDF. Its tunables (timeout, retries, max
tokens, image limits) are environment variables; see the summary settings
in config/settings.py.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

from config.settings import EXPORTS_DIR, IMAGES_DIR
from src.db.store import DocumentInfo
from src.ingestion.summarise import check_summary_server
from src.ingestion.pipeline import run_complete_ingestion_pipeline, store_export
from src.logger import get_logger

logger = get_logger(__name__)


def _inputs(paths: list[str]) -> list[Path]:
    """Expand folders to the PDFs inside them, sorted by name; keep files as given."""
    found: list[Path] = []
    for raw in paths:
        path = Path(raw)
        found.extend(sorted(path.glob("*.pdf")) if path.is_dir() else [path])
    return found


def main() -> int:
    """Parse arguments, ingest each PDF, and return the process exit code."""
    parser = argparse.ArgumentParser(description="Ingest PDFs or chunk exports into Postgres.")
    parser.add_argument("paths", nargs="+", help="PDF files, folders of PDFs, or .json chunk exports")
    parser.add_argument("--images", default=IMAGES_DIR,
                        help="for PDFs: folder the figure files are written to (default: %(default)s)")
    parser.add_argument("--exports", default=EXPORTS_DIR, help="chunk exports folder (default: %(default)s)")
    parser.add_argument("--replace", action="store_true",
                        help="for .json exports: replace a document the database already holds")
    parser.add_argument("--name", help="for one document: the name printed on it, such as LM317")
    parser.add_argument("--maker", help="for one document: who publishes it, such as 'Texas Instruments'")
    parser.add_argument("--literature", help="for one document: the maker's literature number, such as SLVS044Z")
    args = parser.parse_args()

    inputs = _inputs(args.paths)
    info = DocumentInfo(args.name, args.maker, args.literature)
    if info.given() and len(inputs) != 1:
        parser.error("--name, --maker and --literature describe one document; give exactly one PDF or export")
    if any(path.suffix.lower() != ".json" for path in inputs):
        check_summary_server()
    logger.info("Ingesting %d files", len(inputs))

    done, skipped, failed = [], [], []
    for n, pdf in enumerate(inputs, start=1):
        logger.info("[%d/%d] %s", n, len(inputs), pdf)
        t0 = time.monotonic()
        try:
            if pdf.suffix.lower() == ".json":
                store_export(pdf, replace=args.replace, info=info)
            else:
                run_complete_ingestion_pipeline(pdf, args.images, args.exports, info=info)
        except FileExistsError as exc:
            logger.info("  Skipped: %s", exc)
            skipped.append(pdf)
            continue
        except Exception:
            logger.exception("  Failed: %s", pdf)
            failed.append(pdf)
            continue
        logger.info("  Done in %.0fs", time.monotonic() - t0)
        done.append(pdf)

    logger.info("Ingested %d, skipped %d, failed %d", len(done), len(skipped), len(failed))
    for pdf in failed:
        logger.info("  failed: %s", pdf)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
