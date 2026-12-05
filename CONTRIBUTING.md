# Contributing

This guide sets up the project for development: installing it, running each part, ingesting new documents, and the conventions for changes. What the project is and why it exists is in the [README](README.md). The working rules, architecture rules, recorded decisions and the current plan are in [AGENTS.md](AGENTS.md); read it before a non-trivial change.

## Contents

- [Prerequisites](#prerequisites)
- [Setup](#setup)
- [Environment variables](#environment-variables)
- [Dependencies](#dependencies)
- [Running the API](#running-the-api)
- [Running KiCraft](#running-kicraft)
- [Tests](#tests)
- [Evaluation](#evaluation)
- [Database](#database)
- [Ingesting a new PDF](#ingesting-a-new-pdf)
- [Running with Docker](#running-with-docker)
- [Deploying](#deploying)
- [Configuration](#configuration)
- [Project structure](#project-structure)
- [Making a change](#making-a-change)
- [Troubleshooting](#troubleshooting)

## Prerequisites

| Tool | Needed for | Install |
|---|---|---|
| git | cloning | usually present; `xcode-select --install` on a Mac |
| [uv](https://docs.astral.sh/uv/) | the virtual environment and every Python package | `brew install uv` |
| Python 3.13 | running the code | `uv sync` downloads it when the machine lacks it |
| poppler, tesseract, libmagic, pandoc | ingestion only | see [Ingesting a new PDF](#ingesting-a-new-pdf) |
| Docker | building the API image only | [Docker Desktop](https://www.docker.com/products/docker-desktop/) |

You also need a Gemini API key, a watsonx.ai API key with its project id, and a Postgres database with pgvector; see [Environment variables](#environment-variables) and [Database](#database).

## Setup

The six documents' summaries ship in `exports/` and their figures in `dbv2/images/`, so no PDF parsing tools are needed: you create the tables and store the summaries in your own database (step [Database](#database)), and the API and the website run.

Clone the repository:

```bash
git clone https://github.com/moksh-m9u/Ki-Craft.git
```

```bash
cd Ki-Craft
```

Create the virtual environment and install the API's dependencies and the development tools (tests, migrations). `pyproject.toml` lists them and `uv.lock` pins the exact versions; uv also downloads Python 3.13 if the machine lacks it:

```bash
uv sync
```

Ingesting PDFs needs the `ingest` extra, which brings `unstructured[pdf]` and with it torch (about 3 GB on Linux). Add it, and `local` if you summarise with the local model, to the same command; a plain `uv sync` removes extras you leave out:

```bash
uv sync --extra ingest --extra local
```

```bash
source .venv/bin/activate
```

Create `.env` from the template and fill in the keys and the two database URLs (see [Environment variables](#environment-variables)):

```bash
cp .env.example .env
```

Create the tables and load the six documents into your database, as described in [Database](#database):

```bash
alembic upgrade head
```

```bash
python -m scripts.ingest exports/*.json
```

Check that the code imports and the tests pass:

```bash
python -m pytest -q -p no:cacheprovider
```

Start the API in one terminal:

```bash
uvicorn api.main:app --reload --port 8001
```

Start the website in a second terminal (it needs Node.js; install its packages once):

```bash
npm --prefix frontend install
```

```bash
API_BASE_URL=http://127.0.0.1:8001 npm --prefix frontend run dev
```

Open http://localhost:3000/ask and ask a question.

## Environment variables

Copy `.env.example` to `.env` in the repository root and fill in the values. Write the values without quotes: `docker run --env-file` reads each line literally, so a quoted value reaches the container with the quotes included. `.env` is ignored by git; never commit it.

```bash
cp .env.example .env
```

| Variable | Needed for | Notes |
|---|---|---|
| `GEMINI_API_KEY` | Answer generation | Create one at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| `WATSONX_API_KEY` | Embedding every question, and every chunk at ingestion | An IBM Cloud API key |
| `WATSONX_PROJECT_ID` | Same | The id of your watsonx.ai project |
| `WATSONX_URL` | Same | Region endpoint; defaults to `https://eu-de.ml.cloud.ibm.com` |
| `DATABASE_URL` | Postgres (Neon), pooled | From the branch's Connect dialog with connection pooling on; the host contains `-pooler` |
| `DATABASE_URL_DIRECT` | Migrations and bulk copies | The same string with `-pooler` removed from the host |
| `PRODUCTION_DATABASE_URL_DIRECT` | Maintainers only: copying documents to production | The `production` branch's direct string; only `scripts/copy_document.py` reads it |
| `API_BASE_URL` | Website (`frontend/`) | Where the site's `/api/rag` proxy finds the API |
| `GENERATION_MAX_TOKENS` | API | Output token limit per answer; defaults to 512 |
| `CLERK_ISSUER` | API: sign-in on the query routes | The Clerk Frontend API URL (Clerk dashboard, API keys). Unset turns sign-in off, for local development only |
| `CLERK_AUTHORIZED_PARTIES` | Same | The site origins a session token may come from, comma-separated (`https://kicraft.vercel.app`, `http://localhost:3000`) |
| `QUERY_UNLIMITED_USERS` | API: sign-in | Clerk user ids with no limits, comma-separated |
| `QUERY_DAILY_TOKENS`, `QUERY_TOKEN_RESERVE`, `QUERY_BURST`, `QUERY_REFILL_SECONDS`, `RETRIEVE_BURST`, `RETRIEVE_REFILL_SECONDS`, `SERVER_KEY_MAX_TOP_K`, `SERVER_KEY_MAX_IMAGES`, `GUEST_QUESTIONS_PER_BROWSER`, `GUEST_QUESTIONS_PER_IP`, `GUEST_MAX_QUESTION_CHARS`, `GUEST_MAX_TOP_K`, `GUEST_MAX_IMAGES` | API: request limits (`api/limits.py`) | Defaults in the configuration table below |
| `RAG_PROXY_SECRET` | API and website | The same random value on both (`openssl rand -hex 32`); lets the site's proxy name the visitor's IP address and a guest's browser. Unset, retrievals are limited per Vercel server address and guests cannot ask |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Website (`frontend/.env.local`) | Clerk's two keys for the site; see [frontend/README.md](frontend/README.md) |
| `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `STORAGE_BUCKET` | API: the PDF viewer | The S3-compatible bucket holding each document's original PDF as `pdfs/<source>.pdf` (Backblaze B2 today: the bucket's S3 endpoint, an application key limited to the bucket, and its name). Unset, `GET /v1/documents/{id}/pdf` answers 503 |
| `LANGSMITH_API_KEY`, `LANGSMITH_TRACING`, `LANGSMITH_PROJECT` | Optional tracing | Leave unset to run without tracing; the langsmith library reads these itself |
| `UNSTRUCTURED_API_KEY`, `UNSTRUCTURED_URL` | Not used by the code yet | For Unstructured's hosted Parse API, the planned production parser |

## Dependencies

`pyproject.toml` is the one list, split by who needs the package, so the API image stays small:

| Where in `pyproject.toml` | Who needs it | Installed by |
|---|---|---|
| `dependencies` | the API, so the Docker image (Render) and CI too | `uv sync`; the image installs `api/requirements.txt`, the same list pinned |
| `ingest` extra | ingesting PDFs (`unstructured[pdf]`, which brings torch) | `uv sync --extra ingest` |
| `local` extra | the local summary model (`mlx-vlm`, Apple silicon) | `uv sync --extra local` |
| `dev` group | tests, migrations (`alembic`), the golden-set review page | `uv sync` |

A package the API imports goes in `dependencies`; one only ingestion needs goes in the `ingest` extra; one only tests or tooling need goes in the `dev` group. The website's packages are in `frontend/package.json`. Then update the lock file and the environment:

```bash
uv lock
```

```bash
uv sync --extra ingest --extra local
```

`api/requirements.txt` is `uv.lock` exported in pip's format for the main `dependencies` list, with every version pinned, so production runs the versions the tests ran. Export it again after every `uv lock`, and commit `pyproject.toml`, `uv.lock` and `api/requirements.txt` together; CI fails when the export and the lock disagree:

```bash
uv export --frozen --no-dev --no-hashes --format requirements-txt -o api/requirements.txt
```

## Running the API

```bash
uvicorn api.main:app --reload --port 8001
```

The first request to `/health` should return `{"status":"ok","database":"connected"}`:

```bash
curl http://127.0.0.1:8001/health
```

Interactive documentation is at http://127.0.0.1:8001/docs.

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | Lists the endpoints |
| GET | `/health` | Reports whether the database answers |
| POST | `/v1/retrieve` | Returns the retrieved chunks, with no LLM call |
| POST | `/v1/query` | Retrieves, then answers with the default model, or with the provider, model and key in an optional `llm` object |
| POST | `/v1/query/stream` | The same, streamed token by token over Server-Sent Events |
| GET | `/v1/images/{record_id}/{position}` | Serves one figure of a stored chunk, at a stable URL |
| GET | `/v1/providers` | Lists the providers and models the `llm` object accepts |
| GET | `/v1/documents` | Lists the indexed documents with their chunk, figure and table counts |
| GET | `/v1/documents/{document_id}/chunks` | One page of a document's chunks, in reading order (`offset`, `limit`) |

Retrieve chunks only:

```bash
curl -X POST http://127.0.0.1:8001/v1/retrieve -H 'Content-Type: application/json' -d '{"query": "LM555 astable operation frequency formula", "top_k": 10}'
```

Ask a question:

```bash
curl -X POST http://127.0.0.1:8001/v1/query -H 'Content-Type: application/json' -d '{"query": "What is the dropout voltage of the TLV1117?"}'
```

Ask with another model and your own key (the API has no server-side key for other providers, so `api_key` is required whenever `llm` is sent):

```bash
curl -X POST http://127.0.0.1:8001/v1/query -H 'Content-Type: application/json' -d '{"query": "What is the dropout voltage of the TLV1117?", "top_k": 5, "max_images": 3, "llm": {"provider": "groq", "model": "openai/gpt-oss-120b", "api_key": "YOUR_GROQ_API_KEY", "max_tokens": 2048}}'
```

Stream an answer:

```bash
curl -N http://127.0.0.1:8001/v1/query/stream -H 'Content-Type: application/json' -d '{"query": "What is the output voltage range of the LM317?"}'
```

The full request and response shapes are in [docs/API.md](docs/API.md).

## Running KiCraft

The Next.js frontend lives in `frontend/`. It serves the product homepage, Ask workspace, and document library. Run it alongside FastAPI. [KiCraft setup and code walkthrough](frontend/README.md)

## Tests

The suite runs without network access; external clients are mocked.

```bash
python -m pytest -q -p no:cacheprovider
```

Run one file or one test:

```bash
python -m pytest -q -p no:cacheprovider tests/models/test_embed.py
```

GitHub Actions runs the same suite on every push to `main` and every pull request (`.github/workflows/ci.yml`), on a clean machine with no `.env`, so a test that only passes with your own keys fails there. The same workflow typechecks and builds the frontend, builds the API image, and checks that `api/requirements.txt` matches `uv.lock`.

## Evaluation

The golden set (`evals/dataset/golden_set.json`, 82 questions the owner approved and an audit corrected) measures retrieval and answers. Everything reads the Neon `dev` database and `.env`; results and findings are in `docs/TRADEOFFS.md`, section 14, and `evals/README.md` is the guide to the folder.

**The pipeline.** `python -m evals.pipeline` runs four stages for one configuration, the answer model plus a search, whose latest results are kept in `evals/results/<model>-<search>/` (a live configuration names the live search type, such as `gemini-3.5-flash-lite-live-hybrid`):

| Stage | What it does | Calls | Writes |
|---|---|---|---|
| `retrieval` | Records the final 5 chunks and the pool of 20 for every question | the `dev` database; watsonx only for a new question wording | `retrieval.jsonl` |
| `answers` | Records answers through the real answer path: chunks, figures, citations, tokens | Gemini, one per question without a current answer, 15 a minute | `answers.jsonl`; a question that errored, was reworded or was answered on another corpus is answered again |
| `grade` | Scores both with the code graders and the model judge, kept apart in each row (`code`, `model`) | the local Qwen3.5-4B judge (MLX, `uv sync --extra local`) only for answers not judged yet | `grades.jsonl` |
| `report` | One table per kind of grader, each number tagged `[code]`, `[model]` or `[human]`, and a paired comparison with `--baseline` | none | `report.md` |

Every stage adds its entry to the run's `manifest.json`: when it ran, the commit, the golden set's version and the corpus fingerprint.

```bash
python -m evals.pipeline
```

```bash
python -m evals.pipeline --search hybrid-named --stages grade,report --baseline gemini-3.5-flash-lite-live-mmr
```

```bash
python -m evals.pipeline --stages retrieval,grade,report
```

The results recorded with the old MMR search are graded again with `RETRIEVAL_SEARCH_TYPE=mmr python -m evals.pipeline --stages grade,report`.

**The rest of the folder.**

| Path | What it is | Calls |
|---|---|---|
| `evals/dataset/review.py` | Streamlit page to review and approve questions (needs the API running): `streamlit run evals/dataset/review.py` | none |
| `evals/graders/code/` | Code graders: retrieval hits (`retrieval.py`) and the whole-value key-fact check (`key_facts.py`) | none |
| `evals/graders/model/answer_judge.py` | The model judge's prompt and loader | none until it grades |
| `evals/experiments/compare_retrieval.py` | Compares search methods and query variants (rewrite, HyDE) with paired bootstrap intervals; saved `query_variants.json` and `results/` | Gemini only for missing variants |
| `evals/experiments/select_parts.py` | Chooses parts from spec cards for the selection questions; saved `part_cards.json` | Gemini only for missing or changed cards and needs |
| `evals/shared/` | The paired bootstrap interval (`stats.py`) and Gemini free-tier pacing (`rate_limit.py`) | none |

```bash
python -m evals.experiments.compare_retrieval --held-out
```

```bash
python -m evals.experiments.select_parts
```

The website's Evaluation page (`/evaluation`) shows these results from a snapshot, `frontend/src/features/evaluation/evaluation-data.json`, since the site never reads `evals/` itself. After an evaluation run, rebuild and commit the snapshot from the repository root:

```bash
python -m evals.publish_site_data
```

The page's explanations live in `frontend/src/features/evaluation/sections/`, one file per sidebar group, and its figures in `figures/`; a new approach gets a section in its group's file.

Gemini at temperature 0 can still vary between runs, which is why its outputs are saved rather than regenerated. `uv add` and a plain `uv sync` remove the `ingest` and `local` extras, so run `uv sync --extra ingest --extra local` again afterwards.

## Database

Everything the API reads lives in Postgres with the pgvector extension: documents, chunks with their summaries, original text, tables and embeddings, and figure paths. The figure image files themselves stay in `dbv2/images/`. Any Postgres 15 or later with pgvector works:

- **Neon (what the project uses).** Create a free project at neon.com in the region nearest your API, and copy two connection strings from the Connect dialog: pooled (connection pooling on, the host contains `-pooler`) into `DATABASE_URL`, and direct (pooling off) into `DATABASE_URL_DIRECT`. The maintainers develop on a `dev` branch; the deployed API reads `production`.
- **Docker.** `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres pgvector/pgvector:pg17`, then set both variables to `postgresql://postgres:postgres@localhost:5432/postgres`.
- **Any other host** with pgvector available (Supabase through its session pooler, a managed Postgres, a local install).

Then create the tables and store the six shipped documents. Storing re-embeds each summary with watsonx (310 calls' worth of text, about 100,000 tokens) and writes no summaries, since those are in `exports/`:

```bash
alembic upgrade head
```

```bash
python -m scripts.ingest exports/*.json
```

Chunks stored this way get new record ids, so figure URLs differ from another database's; they are stable within one database.

### From dev to production

The maintainers keep `.env` pointed at the `dev` branch, so ingestion, tests and experiments never touch the live data. A new document is ingested into `dev`, checked there, and then copied to `production` unchanged: the same record ids, summaries and vectors, with no embedding or summary call.

```bash
python -m scripts.copy_document new_datasheet
```

The script reads `DATABASE_URL_DIRECT` (dev) and writes `PRODUCTION_DATABASE_URL_DIRECT`. Each document is copied in one transaction. A document production already holds is skipped unless `--replace` is given. The figure files are not in the database: commit the new files in `dbv2/images/` and the export in `exports/`, then redeploy.

### Migrations

The Postgres tables are described in `src/db/schema.py` and created by the Alembic migrations in `migrations/versions/`. Alembic connects with `DATABASE_URL_DIRECT`, the direct host, because a migration is one long session and the pooler is per transaction.

```bash
alembic upgrade head
```

```bash
alembic current
```

```bash
alembic check
```

`alembic check` reports any difference between `schema.py` and the database. A schema change is a new migration: edit `schema.py`, generate a draft with `alembic revision --autogenerate -m "what changed"`, read and correct it, and run `upgrade`. `alembic downgrade -1` undoes the latest one.

A migration reaches `production` only after it has run on `dev` and the owner has approved it, and before the code that needs it is deployed. Every migration so far only adds, so the running API keeps working while it runs. This runs Alembic with `DATABASE_URL_DIRECT` replaced by the production string for that one command (`python-dotenv` never overrides a variable that is already set), without printing it:

```bash
python -c "import os; from dotenv import load_dotenv; load_dotenv(); os.environ['DATABASE_URL_DIRECT'] = os.environ['PRODUCTION_DATABASE_URL_DIRECT']; from alembic.config import main; main(['upgrade', 'head'])"
```

Migration `0002` adds each chunk's keyword-search words (`search_words`, `search_length`) as generated columns with a GIN index: Postgres fills them for existing rows when it runs and for every new row afterwards, so ingestion and `copy_document` need nothing extra.

## Ingesting a new PDF

Ingestion of PDFs is not needed to use the six documents that ship with the repository (see [Database](#database)). Read this section before running it:

- It calls a vision model once for every chunk with tables or figures: Qwen3.5-4B on your Mac through `mlx_vlm.server`, which must be running first; see below.
- It calls watsonx once per chunk for the embedding.
- It writes to the database at `DATABASE_URL_DIRECT`, and figure files to `dbv2/images`.
- One script, `scripts/ingest.py`, takes either input. Both are stored by the same function, `src/ingestion/pipeline.py:store_export`: a PDF is first turned into an export, then stored like any other. Each figure becomes a file in `dbv2/images` once every summary has succeeded; the export lists each chunk's figure paths (`image_paths`), and the `images` table stores them. The `documents` table holds the `source` name and, when given, the document's printed name, maker and literature number; replacing a document keeps its row and swaps only its chunks.
- An export (`exports/<name>.json`) is an object with two keys: `document`, what people call it (`name`, `maker`, `literature`, each null when unknown), and `chunks`, one entry per chunk with the fields of `src/chunk.py:Chunk` except the record id: `source`, `chunk_id`, `summary`, `raw_text`, `tables_html`, `image_paths` and `regions`. Figures are files, never inside the export.

| Input | What it does |
|---|---|
| a PDF, or a folder of PDFs | Parses, chunks, summarises, writes the figure files and then the export to `exports/<pdf name>.json`, and stores it as below. It skips a PDF whose export already exists or that the database already holds, before any summarising. If storing fails, the export stays, so `python -m scripts.ingest exports/<pdf name>.json` finishes the job without summarising again |
| a `exports/<name>.json` export | Embeds the existing summaries and stores the chunks, with no summarising. It refuses a document the database already holds unless `--replace` is given; replacing embeds first, then swaps the old chunks for the new ones in one transaction. The figure files the export names must already exist; they are not changed. Replaced chunks get new record ids |

PDF parsing needs programs that no Python dependency file installs: poppler reads PDFs, tesseract does OCR, libmagic detects file types and pandoc converts formats.

```bash
brew install poppler tesseract libmagic pandoc
```

On Ubuntu or Debian:

```bash
sudo apt-get install -y poppler-utils tesseract-ocr libmagic1 pandoc
```

Run the pipeline on one PDF:

```bash
python -m scripts.ingest path/to/document.pdf
```

For one document, `--name`, `--maker` and `--literature` record what people call it, which the site shows in place of the file name (`documents.name`, `maker`, `literature`; `GET /v1/documents` serves them):

```bash
python -m scripts.ingest data/lm7805.pdf --name LM7805 --maker "Texas Instruments" --literature SLVS056Q
```

The export keeps them too (its `document` object), so a database built from `exports/` alone shows the same names. Given for an existing export, they replace its values and are saved back into it. Replacing a document keeps a field no one gave, and `scripts/copy_document.py` copies them to production.

### Summarising with a local model

`mlx-vlm` is an optional extra that installs only on Apple silicon (add `--extra ingest` as well, so ingestion keeps working):

```bash
uv sync --extra ingest --extra local
```

Start the model server in its own terminal and leave it running. The first start downloads the model (about 3 GB) into the Hugging Face cache:

```bash
python -m mlx_vlm.server --model mlx-community/Qwen3.5-4B-MLX-4bit --host 127.0.0.1 --port 8080
```

Then ingest one PDF, or every PDF in a folder:

```bash
python -m scripts.ingest data/
```

To check the summaries before they reach the shared database, send the chunks to a scratch database (for example a throwaway Neon branch, by pointing `DATABASE_URL_DIRECT` at it for this one command). The figures still go to `dbv2/images` and the export to `exports/`, since the export names the figure files where they were written:

```bash
DATABASE_URL_DIRECT=<scratch database URL> python -m scripts.ingest data/ne555.pdf
```

Once the summaries look right, store that export as it is, with no summary model call (it is refused if the database already holds that document):

```bash
python -m scripts.ingest exports/ne555.json
```

Each PDF is done in full or not at all. A PDF whose export (`exports/<name>.json`) already exists is skipped, and a PDF that fails is logged while the batch carries on, so an interrupted overnight run resumes with the same command. `--images` and `--exports` write figures and exports somewhere other than the tracked folders, for a throwaway run: an export written that way names figures the API will not serve, since it serves only files inside `dbv2/images`. If you reject a run's summaries, delete its export; the next run of that PDF rewrites its figure files and removes the ones it no longer has.

The summary settings are environment variables (defaults in `config/settings.py`):

| Variable | Default | What it does |
|---|---|---|
| `SUMMARY_BASE_URL` | `http://127.0.0.1:8080/v1` | Where `mlx_vlm.server` listens |
| `SUMMARY_MODEL` | `mlx-community/Qwen3.5-4B-MLX-4bit` | Model id sent to the server |
| `SUMMARY_MAX_TOKENS` | `512` | Longest summary; the embedder reads only the first 512 tokens |
| `SUMMARY_TEMPERATURE` | `0.0` | Sampling temperature |
| `SUMMARY_TIMEOUT_SECONDS` | `300` | One call's time limit before a retry |
| `SUMMARY_MAX_RETRIES` | `2` | Retries, with exponential backoff, before the PDF fails |
| `SUMMARY_MAX_IMAGES` | `0` | Most figures per call (0 = all) |
| `SUMMARY_MAX_PIXELS` | `1003520` | Figures larger than this area are downscaled by the server |
| `SUMMARY_REPETITION_PENALTY` | `1.1` | Discourages repeated lines |
| `SUMMARY_THINKING` | `false` | Lets the model reason first (spends `SUMMARY_MAX_TOKENS`) |

After a new document is stored, upload its PDF to the bucket as `pdfs/<source>.pdf`, the exact file that was ingested, so the viewer can show it; until Checkpoint 7 this is a manual step (the bucket's web page, or any S3 client). Uploading a PDF through the API, with a hosted parser in production, is the goal of Checkpoint 7 in [AGENTS.md](AGENTS.md).

## Running with Docker

The image contains only the backend code and the figure files (`api/`, `src/`, `config/`, `dbv2/images/`), and installs only `api/requirements.txt`, which pins every version. The chunks live in Postgres, so the container needs `DATABASE_URL` at run time along with the other credentials; the image holds no secrets. The server runs as an unprivileged user, `app`, which can write only `logs/`; the code and figure files stay owned by root. Render runs this image and sets `PORT` itself.

Build:

```bash
docker build -t multimodal-rag-api .
```

Run:

```bash
docker run --rm -p 8000:8000 --env-file .env multimodal-rag-api
```

Check:

```bash
curl http://127.0.0.1:8000/health
```

On an Apple Silicon Mac the build above produces a `linux/arm64` image. To build for an amd64 server and push it to Docker Hub, log in and replace `<user>` with your Docker Hub username:

```bash
docker login
```

```bash
docker buildx build --platform linux/amd64 -t <user>/multimodal-rag-api:latest --push .
```

## Deploying

The API runs on Render from the image above and reads the Neon `production` branch; the website runs on Vercel and reaches the API only through its `/api/rag` proxy. Deploy the API first, so the site never calls an older API than the one it was built against.

1. Build and push the amd64 image (the two commands at the end of [Running with Docker](#running-with-docker)).
2. On the Render service, choose Manual Deploy, Deploy latest reference. Render pulls the new `:latest` image and keeps the old container serving until the new one passes its health check, which takes a few minutes. The service's environment holds `DATABASE_URL` (the production pooled string), `GEMINI_API_KEY`, `WATSONX_API_KEY`, `WATSONX_PROJECT_ID`, `WATSONX_URL`, and for sign-in `CLERK_ISSUER` (the production Clerk instance), `CLERK_AUTHORIZED_PARTIES=https://kicraft.vercel.app`, optionally `QUERY_UNLIMITED_USERS`, `RAG_PROXY_SECRET` (the same value as on Vercel), and the four `STORAGE_*` variables for the PDF bucket.
3. Check the API (the free service sleeps when idle, so the first request can take a minute):

```bash
curl https://kicraft.onrender.com/health
```

4. Deploy the website from `frontend/`, with any uncommitted frontend changes stashed first, because the Vercel CLI uploads the working files, not the last commit. The project and its variables (`API_BASE_URL`, `SITE_URL`, the two Clerk keys and `RAG_PROXY_SECRET`) are described in [frontend/README.md](frontend/README.md#deployment).

```bash
cd frontend && vercel deploy --prod
```

5. Check the site: the library page loads its document list from the API, so a `200` shows both halves are connected.

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://kicraft.vercel.app/library
```

## Configuration

Every tunable lives in `config/settings.py`.

| Setting | Value | Purpose |
|---|---|---|
| `EMBEDDING_MODEL` | `ibm/granite-embedding-278m-multilingual` | Embedding model on watsonx.ai; changing it means re-indexing |
| `EMBEDDING_MAX_INPUT_TOKENS` | `512` | The model's input limit; longer text is truncated |
| `GENERATION_MODEL` | `gemini-3.5-flash-lite` | Default answer model |
| `GENERATION_MAX_TOKENS` | `512` | Output limit per answer (environment variable) |
| `GENERATION_MAX_IMAGES` | `3` | Most figures sent to the model, in chunk order; 0 sends all (environment variable) |
| `RETRIEVAL_SEARCH_TYPE` | `hybrid` | `hybrid`, or `mmr` to re-run the evaluation's old baseline (environment variable; anything else stops startup) |
| `RETRIEVAL_K` | `5` | Chunks returned; all of them go to the model (environment variable) |
| `RETRIEVAL_MERGE_DEPTH` | `50` | Hybrid only: how many results of the embedding and the BM25 rankings the merge looks at (environment variable) |
| `RETRIEVAL_RRF_K` | `60` | Hybrid only: RRF's constant; each chunk scores `1 / (k + rank)` per ranking (environment variable) |
| `QUERY_DAILY_TOKENS` | `50000` | Model tokens each signed-in user may spend per UTC day with the server's model key; own-key questions spend none (environment variable) |
| `QUERY_TOKEN_RESERVE` | `8000` | Tokens reserved when a question starts, replaced by the real count when it ends (environment variable) |
| `QUERY_BURST`, `QUERY_REFILL_SECONDS` | `3`, `20` | Questions per user at once, and seconds until one more is allowed (environment variables) |
| `RETRIEVE_BURST`, `RETRIEVE_REFILL_SECONDS` | `10`, `1` | Retrievals per visitor IP at once, and seconds until one more is allowed (environment variables) |
| `GUEST_QUESTIONS_PER_BROWSER`, `GUEST_QUESTIONS_PER_IP` | `2`, `10` | Free questions a visitor without an account may ask: per browser (a cookie id) over all days, and per IP address per UTC day; past either, the site asks them to sign in (environment variables) |
| `GUEST_MAX_QUESTION_CHARS`, `GUEST_MAX_TOP_K`, `GUEST_MAX_IMAGES` | `500`, `5`, `3` | The size of a guest question; above it is a 422 (environment variables) |
| `SERVER_KEY_MAX_TOP_K`, `SERVER_KEY_MAX_IMAGES` | `10`, `5` | Largest `top_k` and `max_images` a question without `llm` may ask for; above them, or `max_images=0`, is a 422. The site's settings dialog mirrors them (environment variables) |
| `RETRIEVAL_FETCH_K` | `20` | MMR: candidates fetched before MMR picks `RETRIEVAL_K`; the evaluation's retrieval stage records this many as each question's pool (environment variable) |
| `RETRIEVAL_LAMBDA_MULT` | `0.5` | MMR only: 1 is pure relevance, 0 is pure diversity (environment variable) |
| `IMAGES_DIR` | `dbv2/images` | Figure files |
| `PDF_STRATEGY` | `hi_res` | `unstructured` parsing mode |
| `CHUNK_MAX_CHARACTERS` | `3000` | Largest chunk |

The providers and models the `llm` object accepts are listed in `config/providers.py`, and served by `GET /v1/providers`.

## Project structure

```
config/
  settings.py            every tunable and environment variable
  providers.py           LLM providers and models the llm object accepts
src/
  chunk.py               Chunk: the typed chunk ingestion and every query step pass
  models/                the model clients
    embed.py               the one embedding factory (watsonx Granite)
    llm.py                 the one chat model factory: catalogue entry -> LangChain client
  db/                    Postgres
    schema.py              tables: documents, chunks (vector(768), generated search words), images, query_usage
    connection.py          Neon URL -> SQLAlchemy URL for psycopg 3
    chunks.py              the shared SELECT for stored chunks, row -> Chunk
    store.py               one document's rows: write, read, copy
    browse.py              lists the stored documents and a document's chunks in order
    quota.py               the daily token budget per user
  figures.py             a stored figure path -> its file, only inside the images folder
  tables.py              stored HTML tables -> Markdown for prompts
  logger.py              logging setup
  ingestion/             offline: PDF -> elements -> chunks -> summaries -> Postgres
    extract.py             unstructured partition_pdf
    chunking.py            chunk_by_title
    summarise.py              vision LLM summary per chunk
    export.py              Chunk list <-> JSON export (figure paths, no bytes)
    pipeline.py            PDF to export (writes figure files), and an export to Postgres rows
  retrieval/
    search.py              hybrid search (pgvector + BM25, RRF), similarity, MMR, threshold, and the retriever
    prompt.py              builds the multimodal prompt, chooses and labels the figures
    generate.py            retrieves, streams the answer, traces
    usage.py               adds up streamed token counts and prices them
api/
  main.py                FastAPI app: lifespan, error handlers, routers
  routers/               endpoints by purpose: system, retrieval, query, providers, documents, images
  service.py             owns the database engine and embedding client, chooses each request's model
  responses.py           turns chunks and figures into response bodies
  schemas.py             request and response models
  openapi_examples.py    docs text and example payloads shown at /docs
  requirements.txt       the backend's packages at exact versions, exported from uv.lock (used by the Dockerfile)
frontend/                the website (Next.js, deployed on Vercel); see frontend/README.md
migrations/              Alembic migrations that create the Postgres tables (alembic.ini at the root)
scripts/                 ingestion (ingest.py) and the dev-to-production copy (copy_document.py)
dbv2/images/             the figure files whose paths the database stores
exports/                 per-document chunk exports; Postgres can be rebuilt from them
data/                    source PDFs
evals/                   the evaluation pipeline (pipeline.py) over the golden set: dataset/, stages/, graders/ (code and model), results/, experiments/
tests/                   pytest suite (no network), one folder per code folder
docs/                    API reference, trade-offs, product research, glossary
Dockerfile               backend image
.github/workflows/ci.yml tests, frontend build and image build on every push and pull request
pyproject.toml, uv.lock  every dependency, with exact versions (uv sync)
.env.example             every environment variable, without values
```

## Making a change

- Keep one concern per change, and prefer several small commits to one large one.
- Every module starts with a docstring saying what it is for and where it sits in the data flow; every public function has a docstring and type hints. Comments explain why, not what.
- Business logic lives in `src/`. `api/` routers stay thin, and `frontend/` talks to the backend only over HTTP, through its `/api/rag` proxy.
- Run the tests before every commit. Tests never call the network: mock external clients, as `tests/models/test_embed.py` does.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary` in the imperative, with a body that explains why. Types: `feat`, `fix`, `refactor`, `docs`, `test`, `perf`, `build`, `ci`, `chore`.
- Branch names describe the change: `feat/<feature>`, `fix/<bug>`, `refactor/<area>`.
- A new technical term goes in [docs/GLOSSARY.md](docs/GLOSSARY.md) in the same change.

## Troubleshooting

- **`uvicorn` starts the wrong Python.** Some machines have a stale Homebrew `uvicorn`. Activate `.venv` first, or call `.venv/bin/uvicorn`.
- **A plain `uv sync` removed `mlx-vlm` or `unstructured[pdf]`.** `uv sync` makes the environment match the lock exactly, so it drops extras you did not ask for and packages installed by hand. Use `uv sync --extra ingest --extra local`.
- **`No module named 'cv2'` after `uv sync`.** Older locks also installed `opencv-python-headless`, which shares the `cv2` folder with `opencv-python`; removing it deletes that folder. Run `uv sync --reinstall-package opencv-python`.
- **The Docker container cannot authenticate.** A value in `.env` has quotes; `docker run --env-file` keeps them. Remove them.
