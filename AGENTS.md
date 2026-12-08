# AGENTS.md

Instructions for any coding agent (Claude Code, Codex, Cursor, and others) working in this repository. Read this file before making a change. The companion documents are:

- `docs/TRADEOFFS.md`: why each component is built the way it is, the alternatives, and the current recommendation.
- `docs/PRODUCT_RESEARCH.md`: what users who upload datasheets and PCB documents actually need, and where this project can stand out.
- `docs/GLOSSARY.md`: plain-language explanations of the technical terms used in the code and the docs.
- `docs/API.md`: the API guide for callers: every endpoint, its body and errors, and how to use the answers. `/docs` is generated from the code; this file adds the advice around it. Update it in the same change as an API change.
- `docs/HISTORY.md`: the full log of every finished checkpoint, with the measurements and reasons recorded at the time.
- `CONTRIBUTING.md`: setup, running each part, ingestion, Docker, configuration, and which dependency file a new package goes in. The README is the product page: the vision (an open-source, AI-assisted PCB design and EDA toolkit next to KiCad), who it is for, status by phase, what works today, and links to `CONTRIBUTING.md`, `docs/TRADEOFFS.md` and `docs/PRODUCT_RESEARCH.md` only; the other docs are internal. Keep its Status table in step with the checkpoints below.

## Why this repository exists

This is a multimodal RAG system over electronics documents (datasheets, application notes, and later schematics). A user uploads a PDF and asks questions about it. The answer draws on the text, the tables, and the figures in the document.

The long-term direction is an agent that assists PCB designers through the whole design process. That is explicitly out of scope for now. Do not add agent frameworks, MCP integrations, or web search until the current phase is finished.

**Current phase: make the codebase explainable.** The owner must be able to explain every module, every function, how data travels from PDF to answer, and defend every engineering decision. Much of the code grew quickly and is hard to follow. Every change in this phase should make the code smaller, clearer, or more correct. Behaviour stays the same unless a change fixes a real architectural mistake, and that fix is agreed first.

## How we work together

This is AI-assisted coding, not autonomous coding. The owner stays in control of every decision and every commit.

### The change loop

Follow these steps for every change, however small:

1. **Propose.** Say what you want to change, why, and which files it touches. If there is any decision to make (a library, an API shape, deleting something, a schema), ask first and wait for an answer. Do not pick silently.
2. **Implement one small change.** One concern per change. Prefer several small changes over one large one.
3. **Check it yourself.** Run the test suite and any direct check that applies (an import, a curl against the local API, a script). Report failures honestly with the output.
4. **Hand over.** Give the owner:
   - the exact commands to test the change, each in its own code block;
   - what they should see if it works;
   - a **navigation walkthrough**: where to start reading, the order of files and functions to follow, and the shape of the data at each step. Explain from first principles, assuming no prior context about the change;
   - anything not verified.
5. **Answer questions.** The owner will read the code and ask about it. Answer directly, quoting `file:line` locations.
6. **Commit only when asked.** When the owner says to commit, make one commit for that change.
7. **Push only when asked.** Pushes go straight to `main`, and only after the owner has tested and approved.

If something fails twice in a row, stop and explain the problem rather than looping on fixes. If you need an API key, a Docker image, a model download, or any new software installed, stop and explain exactly what it is, why it is needed, and how large it is, then wait.

### Navigation walkthrough format

After each change, write the walkthrough like this:

```
Start: api/routers/query.py:query()          the HTTP entry point
  -> api/service.py:RAGService.answer()      loads the store once, retrieves
  -> src/retrieval/search.py:retrieve_chunks()  returns list[Chunk]
  -> src/retrieval/generate.py:generate_answer_stream() builds the prompt (prompt.py), streams the LLM
Data: QueryRequest -> list[Chunk] (summary, raw_text, tables_html, image_paths) -> str answer -> QueryResponse
Try: set a breakpoint in X, or run the command below, and look at Y.
```

The owner wants depth here. At each hop, also explain from first principles what the library underneath does for us (FastAPI, LangChain, SQLAlchemy, pgvector, unstructured, and so on): what it receives, what it returns, and what would break without it. Assume no prior knowledge of that library.

### Glossary

`docs/GLOSSARY.md` holds a short plain-language explanation of every technical term the project uses (SSE, HNSW, MMR, RRF, lifespan, and so on). When a change or a document introduces a term that is not there yet, add it in the same change and link to it rather than explaining it again elsewhere.

### Commits and branches

- The owner is the sole author. Never add a `Co-Authored-By` trailer or any other agent attribution, in commits or PR descriptions.
- Use Conventional Commits: `type(scope): summary` in the imperative mood, with a body that explains why. Types: `feat`, `fix`, `refactor`, `docs`, `test`, `perf`, `build`, `ci`, `chore`. Mark breaking API changes with `!` after the type and a `BREAKING CHANGE:` footer.
- Branch names describe the feature (`feat/<feature>`, `refactor/<area>`, `fix/<bug>`) and never contain the word "claude" or any agent name.
- Commit new documents and files promptly once the owner approves them. Untracked files cannot be recovered with git if they are deleted.

## Code style

- Every module starts with a docstring that says what the module is for and where it sits in the data flow.
- Every public function and class has a docstring: what it does, its arguments, what it returns, and what it raises. Private helpers get a one-line docstring.
- No banner comments (`# ----` or `# ====` dividers). If a file needs section dividers, it should probably be split into modules instead.
- No emojis anywhere: code, comments, logs, UI text, commit messages, and docs.
- Comments explain why, not what. Delete comments that restate the code.
- Use type hints on all function signatures.
- Keep things simple enough to explain. Prefer a plain function to a class, and a class to a framework. Do not add an abstraction until there are two real callers.
- Configuration lives in `config/settings.py` and is read from environment variables. No hardcoded secrets or URLs elsewhere.

## Architecture rules

- **Frontend and backend are strictly separate.** `frontend/` (Next.js) talks to the backend only over HTTP: the browser calls the site's own `/api/rag/...` proxy (`frontend/src/app/api/rag/[...path]/route.ts`, allowlist in `frontend/src/lib/rag/paths.ts`), which forwards to `API_BASE_URL`. The frontend never reads `exports/` or `dbv2/` and shares no code with the backend.
- **One FastAPI app, many routers.** `api/main.py` only creates the app, sets up middleware and the lifespan, and includes routers. Each router file in `api/routers/` groups endpoints by purpose and stays thin: validate input, call a service function, shape the response.
- **Business logic lives in `src/`**, not in route handlers. `src/` must not import from `api/`.
- **Heavy objects load once.** The embedding client, the vector store, and LLM clients are created at startup (FastAPI lifespan) or lazily once, never per request.
- **Blocking work stays off the event loop.** Synchronous LangChain calls inside async endpoints run through `asyncio.to_thread` or use the async LangChain methods (`ainvoke`, `astream`).
- **Errors are real HTTP errors.** Failures return 4xx/5xx with a JSON body, never a 200 with an apology string. A failing LLM provider returns 502.

## Repository map

```
config/settings.py      every tunable and environment variable
config/providers.py     catalogue of LLM providers and models the query llm object accepts
src/chunk.py            Chunk: the typed chunk ingestion and every query step pass (no LangChain Document)
src/models/             the model clients
  embed.py                the one embedding client (IBM Granite 278M on our Hugging Face Space, 768 dims)
  llm.py                  the one chat model factory: catalogue entry -> LangChain client; default_llm
src/ingestion/          offline pipeline: PDF -> elements -> chunks -> summaries -> Postgres
  extract.py              unstructured partition_pdf (hi_res, tables, images); drops headers, footers, logos
  chunking.py             chunk_by_title
  summarise.py               vision LLM summary per chunk (local mlx_vlm Qwen3.5-4B)
  export.py               Chunk list <-> JSON export (figure paths, no bytes)
  pipeline.py             runs the steps: summaries -> figure files -> export -> Postgres rows
src/retrieval/
  search.py               hybrid search (pgvector + BM25 in SQL, merged with RRF), MMR for the old baseline; PostgresRetriever
  prompt.py               build the multimodal prompt, label chunks (C1) and figures (IMG1)
  citations.py            read the finished answer's [C1] and [IMG1] citations and check them
  generate.py             retrieve, stream the answer from the model, trace
  usage.py                add up streamed token counts and price them from the catalogue
src/db/                 Postgres, SQLAlchemy Core
  schema.py               tables (documents, chunks with vector(768), generated search words and regions, images, query_usage)
  connection.py           Neon URL -> SQLAlchemy URL for psycopg 3
  chunks.py               the shared SELECT for stored chunks, row -> Chunk
  store.py                one document's rows: is_stored, write_document (one transaction; keeps the document row and its name, maker, literature), read_document, copy_document
  browse.py               lists stored documents, a figure's path, and a document's chunks in order for local tools (no search)
  quota.py                usage counts: members' daily tokens (reserve, then settle or give back) and guests' questions per browser and IP
src/figures.py          a stored figure path -> its file, only inside IMAGES_DIR
src/pdfs.py             a document's name -> a 15-minute signed link to its PDF in object storage (boto3)
src/tables.py           an HTML table -> Markdown for prompts (summaries and answers); spans repeated per cell
src/logger.py           get_logger: one log format, to stdout and logs/pipeline.log
migrations/             Alembic migrations that create those tables (alembic.ini at the root)
api/main.py             FastAPI app: lifespan, error handlers, include_router calls
api/routers/            endpoints by purpose: system, retrieval, query, providers, allowance, documents, images
api/openapi_examples.py docs text and example payloads shown at /docs
api/service.py          RAGService: owns the store and retriever, chooses each request's model, counts questions; returns Chunk objects
api/auth.py             checks the Clerk session token on the query routes; 401 for an invalid one
api/visitor.py          who is asking: the visitor's IP and a guest's browser id, believed only from the site's proxy
api/error_codes.py      every error code the API sends, listed once (provider codes come from src/models/llm.py)
api/limits.py           who may ask how much: members' daily token budget, guests' free questions, burst limits, request size; the allowance
api/responses.py        Chunk, PromptFigure, DocumentSummary -> response bodies; builds figure URLs
api/schemas.py          Pydantic request and response models
api/requirements.txt    the packages the Docker image installs for the API, pinned: pyproject's main list exported from uv.lock (CI checks they match)
.github/workflows/ci.yml  CI: backend tests, frontend typecheck and build, API image build
frontend/               the product UI: Next.js (App Router), React, TypeScript; deployed on Vercel
  src/app/                pages (home, ask, library, what's new, evaluation), the /api/rag proxy, sitemap, robots
  src/features/           one folder per area: ask (chat/, layout/, settings/), evidence, evaluation (one documentation page: sections/ per sidebar group, figures/ per topic), home (board/: the WebGL board), library; backdrop is the circuit background several pages share
  src/lib/                content/ (site metadata, the parts' descriptions and questions, changelog), rag/ (the RAG client and its types), documents.ts (the API's document list, fetched once per page), appearance.ts (site-wide theme), small helpers
  tools/                  build_board_assets.py, which builds the homepage board's mesh data (the evaluation page's data comes from evals/publish_site_data.py)
scripts/                CLI ingestion: PDFs or exports/ files into Postgres (scripts/ingest.py);
                        copy_document.py copies documents from dev to production unchanged
dbv2/images/            the figure files whose paths the database stores
exports/                per-document chunk exports (summaries included); Postgres can be rebuilt from them
evals/                  evaluation of the query path; evals/README.md is the guide
  pipeline.py             the pipeline: retrieval -> answers -> grade -> report, for one configuration
  dataset/                golden_set.json (human-reviewed) and review.py, its review page
  stages/                 the pipeline's stages; results_folder.py names a configuration's folder and keeps its manifest
  graders/code/           code graders: retrieval hits, key facts
  graders/model/          the LLM judge (local Qwen, MLX)
  results/                one folder per configuration: retrieval, answers, grades, report, manifest
  experiments/            one-off studies: strategy comparison, part selection
  shared/                 the pipeline's searches (searches.py: live, mmr, in-memory hybrid), corpus search, bootstrap statistics, Gemini pacing
  publish_site_data.py    writes the evaluation page's snapshot into frontend/
tests/                  pytest suite (no network), one folder per code folder: api, config, db, evals, ingestion, models, retrieval, scripts
```

Data flow at a glance:

```
Ingestion (offline):  PDF -> partition_pdf -> chunk_by_title -> vision summary per chunk
                      -> embed summary (HF Space) -> Postgres rows (summary, vector(768),
                      raw_text, tables_html, figure paths; Postgres derives search_words) + figure files on disk
Query (online):       question -> embed -> pgvector nearest 50 + BM25 best 50 -> RRF -> top 5 rows as Chunks
                      -> multimodal prompt -> Gemini -> answer
```

## Commands

Use the project virtual environment at `/Users/moksh/Multimodal-Rag/.venv` (Python 3.13). A stale Homebrew `uvicorn` exists on the machine, so always call the venv binaries or activate the venv first. `pyproject.toml` is the one dependency list and `uv.lock` pins it; `uv lock` refreshes the lock after `pyproject.toml` changes. Its main list is what the API image installs; PDF ingestion is the `ingest` extra and the local summariser the `local` extra, so sync the main venv with `uv sync --extra ingest --extra local` (a plain `uv sync` removes them). `api/requirements.txt` (the Docker image) is the main list exported from `uv.lock` after every `uv lock`; the Dependencies section of `CONTRIBUTING.md` says where a new package goes.

```bash
source .venv/bin/activate
```

```bash
python -m pytest -q -p no:cacheprovider
```

```bash
uvicorn api.main:app --reload --port 8001
```

```bash
API_BASE_URL=http://127.0.0.1:8001 npm --prefix frontend run dev
```

```bash
python -m scripts.ingest path/to/document.pdf
```

```bash
python -m scripts.ingest data/
```

Notes:

- Tests must not call the network. Mock external clients (see `tests/models/test_embed.py`).
- `.env` points `DATABASE_URL` and `DATABASE_URL_DIRECT` at the Neon `dev` branch. Live checks and ingestion runs use `dev`; `production` is what the deployed API reads, and new documents reach it only through `python -m scripts.copy_document <source>` (no re-embedding, same record ids).
- Live checks load credentials from `.env` with `python-dotenv`. Never print, log, or read secret values. Refer to them only by variable name.

## Environment variables

`GEMINI_API_KEY`, `HF_TOKEN` (the account that owns the private embedding Space), `DATABASE_URL` (Neon, pooled), `DATABASE_URL_DIRECT` (Neon, direct; migrations and bulk copies), `PRODUCTION_DATABASE_URL_DIRECT` (read only by `scripts/copy_document.py`), `API_BASE_URL`, `GENERATION_MAX_TOKENS`, the sign-in settings (`CLERK_ISSUER`, `CLERK_AUTHORIZED_PARTIES`, `QUERY_UNLIMITED_USERS`; the site's own Clerk keys are in `frontend/README.md`), the request limits (`QUERY_DAILY_TOKENS`, `QUERY_TOKEN_RESERVE`, `QUERY_BURST`, `QUERY_REFILL_SECONDS`, `RETRIEVE_BURST`, `RETRIEVE_REFILL_SECONDS`, `SERVER_KEY_MAX_TOP_K`, `SERVER_KEY_MAX_IMAGES`, the guest limits `GUEST_QUESTIONS_PER_BROWSER`, `GUEST_QUESTIONS_PER_IP`, `GUEST_MAX_QUESTION_CHARS`, `GUEST_MAX_TOP_K`, `GUEST_MAX_IMAGES`, and `RAG_PROXY_SECRET`, shared with the site), the object storage for the original PDFs (`STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `STORAGE_BUCKET`), and the LangSmith variables (`LANGSMITH_API_KEY`, `LANGSMITH_TRACING`, `LANGSMITH_PROJECT`). See `config/settings.py` for defaults. The langsmith library reads the LangSmith variables itself (`config/settings.py` only loads `.env`); `LANGSMITH_TRACING=true` turns tracing on.

Ingestion summaries: the local `mlx_vlm.server` at `SUMMARY_BASE_URL`, and the `SUMMARY_*` tunables; see the ingestion section of `CONTRIBUTING.md`.

Also present in `.env` for the hosted parser: `UNSTRUCTURED_API_KEY` and `UNSTRUCTURED_URL` (the v2 Transform API). A planned `PARSER_BACKEND` (`local` in development, `hosted` in production) will choose between local hi_res and the hosted Parse API; see `docs/TRADEOFFS.md`, section 1.

## Decisions made

Recorded so no agent re-opens them. Dates are when the owner decided.

- 2026-11-12: **Postgres + pgvector** replaces Chroma and also holds application data (documents, chats, cache, and later users). Existing chunks, summaries, and embeddings are copied across; nothing is re-summarized.
- 2026-11-12: **API shape changes** (Checkpoint 2):
  - remove `images_base64` from responses;
  - serve figures from disk at stable URLs `/v1/images/{record_id}/{position}`, where `record_id` is the Chroma record UUID. The server looks the file path up in the store and never takes a path from the URL. Changed on 2026-11-14 from `{chunk_id}`: the stored `chunk_id` restarts at 1 in every document (78 distinct values across 270 records), so it cannot identify a figure;
  - merge `/query` and `/query/custom` into one `POST /query` with an optional `llm: {provider, model, api_key, temperature?, max_tokens?}` object. `api_key` is required whenever `llm` is present, so a caller cannot run the server's own key against a model of their choice. No reasoning field for now: the `thinking` option was dropped on 2026-11-15 and native reasoning control is deferred (see Checkpoint 2);
  - add `POST /query/stream` for streaming; it replaces `GET /query/stream`, takes the same body as `POST /query` (including `max_images` and `llm`), and the two routes are the whole query API;
  - return real HTTP errors, with 502 when the LLM provider fails.
- 2026-11-15: **Two query routes, not one with a stream flag.** After Checkpoint 2 the query API is `POST /v1/query` (JSON) and `POST /v1/query/stream` (SSE), with one shared body; model choice is the `llm` object in that body, never a path (`/query/custom` goes). OpenAI and Anthropic use one route with `stream: true`, but Google Gemini (`generateContent` and `streamGenerateContent`), AWS Bedrock (`Converse` and `ConverseStream`), and LangServe (`/invoke` and `/stream`) use separate routes, so both patterns are mainstream. Two routes keep one response type per route, fully described in `/docs`, and a short handler each. POST, not GET, because the body can carry an API key, which must never be in a URL (URLs land in access and proxy logs), and because answers cost tokens and vary, so they must not be cached or retried like a GET. If OpenAI compatibility is ever wanted, add a separate `/v1/chat/completions` adapter.
- 2026-11-22: **Neon hosts Postgres; the API runs on Render.** The backend is already deployed on Render, so Railway's one advantage (private networking next to the API) no longer applies, and Railway's free offer is a one-month trial. Neon has a lasting free plan, pgvector, scale to zero and database branches, which suit the migration check (load a branch, compare it with Chroma, discard it if wrong). Costs accepted: a cold start of about a second after five idle minutes, and the API reaches the database over the public internet (TLS), so the Neon region should match the Render region. Use Neon's pooled connection string; with psycopg 3 that means turning prepared statements off. Tests stay offline. Render's own Postgres was not chosen: its free database expires after a short period.
- 2026-11-13: **`/v1` prefix** on every API endpoint except `/` and `/health`, which stay unversioned for uptime probes. The planned endpoint list is in `docs/TRADEOFFS.md`, section 8.
- 2026-11-13: **Component choices.** `docs/TRADEOFFS.md` marks every option in its tables as (chosen), (future option), (to research), or (not pursued). Alternatives are never deleted. In short:
  - extraction: local unstructured hi_res in development, Unstructured's hosted Parse API in production, switched by one environment variable; free Render or Railway tiers cannot run hi_res;
  - chunking: by title only;
  - enrichment: keep the existing summaries; research a hosted multimodal model that takes 5 to 6 images per call, a local vision model (framework and model), and multi-vector embeddings;
  - embeddings: Granite 278M (watsonx until 2026-12-06, then our Hugging Face Space); no local sentence-transformers in the API image;
  - retrieval: hybrid search once on Postgres; metadata filtering by document and document type still to design;
  - generation: Gemini Flash-Lite stays the default;
  - frontend: React with TypeScript in a later phase; Next.js or Vite decided then;
  - database host: Railway Postgres, tentatively; replaced on 2026-11-22 by Neon, with the API on Render (see above).
- 2026-11-13: **First upload target is datasheets.** Privacy (local mode) is a later add-on. The demo user is a mix of student and working engineer.
- 2026-11-21: **Postgres before the evaluation baseline.** Checkpoint 6 runs before Checkpoint 5; the numbers stay as they are because docs and commits refer to them. The migration copies the same embeddings under the same record ids, so it needs a check that pgvector returns what Chroma returns, not a measure of quality: about 50 real questions, comparing the record ids of the 20 nearest chunks and of the final 5 after MMR. The golden set refers to record ids, which the migration keeps, so it is built on Postgres afterwards and still comes before any change meant to alter results (hybrid search, re-ranking, chunking, a new summarizer or embedding model, the cache).
- 2026-11-13: **Working style.** Keep the checkpoint order (changed once, on 2026-11-21: Checkpoint 6 before 5). There is no fixed deadline; understanding comes before speed. For the evaluation set, the agent drafts questions with expected answers and pages, and the owner reviews every one.
- A chosen option is not frozen. When working on an area, give your own opinion and ask if you see a better path, then proceed with the chosen option unless the owner changes it.
- Auth was deferred to a later phase; reversed on 2026-12-03 for the query routes (see below).
- 2026-11-30: **The Streamlit dashboard is removed.** The Next.js site in `frontend/` (live at kicraft.vercel.app) is the one UI: it asks questions with figures and citations and browses documents and chunks through the API. Two UIs on one API meant every API change was made twice. `app/`, its screenshots in `assets/` and `.streamlit/` are deleted, and `pandas` and `plotly` with them; git history keeps the dashboard. Streamlit stays only as a dev dependency for the local golden-set review page (`evals/dataset/review.py`), which is on `main`.
- 2026-11-30: **Unused dependencies removed.** `langchain`, `langchain-community`, `pillow` and the exact `opencv-python-headless` pin were never imported (`unstructured` brings Pillow and `opencv-python` itself), and `unstructured[all-docs]` became `unstructured[pdf]`, since only PDFs are ingested. The lock lost 30 packages, among them `langgraph`, `openai-whisper` and the Office parsers. One page of `data/lm317.pdf` went through hi_res extraction and chunking unchanged.
- 2026-12-01: **Query path cleanup (breaking API change).** Removed the response fields only the Streamlit dashboard read: `total_images` and `total_tables` from `RetrieveResponse`, `image_count`, `has_table`, `has_image` and `metadata` from each chunk (retrieved and stored), and `answer_characters` from `/v1/query` and the `done` event. Both query routes build their answer part with one function (`api/responses.py:answer_payload`), so the `done` event's `usage` is now checked against `UsageMetadata` too. Generation takes one `src/models/llm.py:ChosenModel` (client, provider id, model id, whether it reads images) instead of three separate arguments, and fills a typed `src/retrieval/usage.py:Usage` instead of a dict.
- 2026-12-01: **Exports name figure files instead of carrying them.** Each `exports/<source>.json` entry is now a `Chunk` without its record id (`source`, `chunk_id`, `summary`, `raw_text`, `tables_html`, `image_paths`); the base64 figures, byte-identical to `dbv2/images`, are gone, and `exports/` went from 34 MB to 0.9 MB. Ingestion passes `Chunk` end to end instead of LangChain `Document`s with a JSON string in their metadata: `src/ingestion/pipeline.py:save_figures` writes the figure files only after every summary has succeeded, `src/ingestion/export.py` writes and checks exports, and `store_export` no longer writes or deletes files. A PDF the database already holds is refused before summarising. The six exports were converted mechanically (no summarising, no embedding); all 310 chunks and 276 figures match the old exports and the `dev` database. Git history still holds the old 35 MB. The trade-off of `Chunk` over LangChain's `Document`, and the adapter to write when a LangChain component needs Documents, is in `docs/TRADEOFFS.md`, section 2 ("The chunk type").

- 2026-12-03: **Hybrid search is the live search.** `RETRIEVAL_SEARCH_TYPE` defaults to `hybrid`: the 50 nearest chunks (pgvector) and the 50 best by BM25, merged with RRF (`k=60`), 5 returned, over all datasheets. The plain question is searched; Question + HyDE was not shipped (72 of 82 against 70, within noise, for a model call per question). BM25 is the formula in SQL over generated `search_words`/`search_length` columns with a GIN index (migration 0002), because Neon refuses the `pg_search` extension and `ts_rank` has no rarity term; the words follow the evaluation's rule, so Postgres ranks exactly as the measured version. The migration runs on `dev` and, with the owner's approval, on `production`. Restricting search to chosen or named datasheets waits for document scoping (Checkpoint 7).
- 2026-12-03: **Sign-in with Clerk and a daily question limit.** Asking a question needs a signed-in user; browsing, the library, figures, retrieval and the evaluation page stay public. The site signs people in with Clerk (Google), and its `/api/rag` proxy forwards the Clerk session token as `Authorization: Bearer`. FastAPI checks the token itself (`api/auth.py`: RS256 signature against Clerk's published public keys, expiry, issuer, and `azp` against the site origins), so calling Render directly without a token gets 401. Each user may ask 5 questions per UTC day with the server's model key (`QUERY_DAILY_LIMIT`), counted in Postgres (`query_usage`, migration 0003) by one upsert that checks and counts together, 429 when spent, and given back when the answer fails; questions with the user's own key (`llm`) and users in `QUERY_UNLIMITED_USERS` are not counted. No global daily cap. The question count was replaced the same day by a token budget (next entry). Clerk was chosen over a library in Next.js (Auth.js, Better Auth) for speed and for verifiable JWTs, at the cost of a vendor holding the user accounts; options and trade-offs are in `docs/TRADEOFFS.md`, section 16. With `CLERK_ISSUER` unset, sign-in is off (local development and tests only). New dependencies: `@clerk/nextjs` (site) and `pyjwt[crypto]` (API).
- 2026-12-03: **Request limits: a daily token budget and burst limits.** The daily limit counts model tokens, not questions: 50,000 per user per UTC day with the server's key (`QUERY_DAILY_TOKENS`, about seven median answers), because one long answer can cost three short ones. `src/db/quota.py` reserves 8,000 tokens when a question starts (`QUERY_TOKEN_RESERVE`), in the same upsert that checks the budget, then swaps the reservation for `Usage.total_tokens` when the answer ends, or gives it back when it fails; a visitor who leaves mid-answer keeps the reservation counted. The last answer of a day may go over the budget. Migration 0004 adds `query_usage.tokens`; `used` keeps counting questions without limiting them. Burst limits are token buckets in the API's memory (one Render instance; a restart refills them): questions per user (3 at once, one more every 20 s; own-key questions included, unlimited users excluded), and `/v1/retrieve`, which needs no sign-in, per visitor IP (10, one a second). The site's proxy names the visitor in `X-Visitor-IP` with `RAG_PROXY_SECRET`, since every request reaches Render from Vercel's servers. Browsing, figures and `/health` have no limit. Every refusal is 429 with `Retry-After`; the reset stays at 00:00 UTC, and the site shows it in the viewer's own time zone. The policy lives in `api/limits.py`; `X-Tokens-Remaining` replaces `X-Queries-Remaining`. Trade-offs in `docs/TRADEOFFS.md`, section 16. Also from the security scan the same day: a question on the server's key may ask for at most 10 chunks and 1 to 5 figures (`SERVER_KEY_MAX_TOP_K`, `SERVER_KEY_MAX_IMAGES`; 422 above them), because the budget learns an answer's cost only at its end and 30 chunks with every figure could cost several days of budget at once; and error responses no longer carry internal text: 503s and `/health` say only "Database unavailable; try again shortly." (the reason can name the database host), and 502s name only the kind of provider failure (`src/models/llm.py:provider_failure`), never the provider's own message.
- 2026-12-03: **Guests may try 2 questions; usage stays on the server.** A visitor without an account may ask 2 questions per browser (a random `HttpOnly` cookie id) and 10 per IP address a day, then the site opens sign-in; both counts live in `query_usage` and the proxy vouches for them with `RAG_PROXY_SECRET`. Guest questions are capped at 500 characters, 5 chunks and 3 figures, with no own key. API responses no longer carry `usage` (model, tokens, latency, figures sent, cost), since it shows the prompt's size; it stays in the LangSmith trace and settles the budget. `X-Tokens-Remaining` is gone: `GET /v1/allowance` gives a member the percentage of today's budget left and a guest the questions left, shown beside the question box. Trade-offs in `docs/TRADEOFFS.md`, section 16.
- 2026-12-03: **Evaluation pipeline and a navigable layout.** `evals/` is one pipeline (`python -m evals.pipeline`: retrieval, answers, grade, report) with folders by role: `dataset/` (human labels), `stages/`, `graders/code/` and `graders/model/` (every score says whether code or the LLM judge gave it), `results/<model>-<search>/` (latest results per configuration, with a manifest of commit, golden-set version and corpus per stage), `experiments/` and `shared/`. No evaluation framework (RAGAS, DeepEval, promptfoo, LangSmith experiments, Inspect AI): every check here is custom, the judge runs locally on MLX, and the site needs local JSON; the pipeline follows Inspect AI's shape (dataset, task, scorers, log) so moving to one later is an adapter. The site's snapshot is written by `evals/publish_site_data.py`, so `frontend/` imports no Python. The same day the code was regrouped without behaviour changes: `src/models/` (llm, embed), `src/db/` gains browse and quota, `src/ingestion/chunking.py`, tests mirror the code folders, `json/` became `exports/`, and the frontend's `features/ask/` (chat, layout, settings), `lib/content/` and the evaluation page (`sections/`, `figures/`) were split. `dbv2/` keeps its name, since production stores figure paths that include it.
- 2026-12-04: **Leftover options removed.** The `similarity` and `similarity_score_threshold` search types and `RETRIEVAL_SCORE_THRESHOLD` are gone: nothing used them. `mmr` stays so the evaluation's old baseline can be re-run (`RETRIEVAL_SEARCH_TYPE=mmr`). The Hugging Face summary backend, `ENHANCEMENT_BACKEND`, `--backend` and `HF_TOKEN` are gone too: its credit ran out and the corpus was summarised locally, so ingestion always uses the local `mlx_vlm.server`. A hosted summariser for uploads is still to be chosen (Checkpoint 7). Exports must now carry `regions`; all six do. `Region.text` stays stored though nothing reads it yet, so a citation can later be narrowed to its line without re-extracting.
- 2026-12-04: **The site reads facts from the API instead of copying them.** Error bodies and the stream's `error` event carry a `code` (`daily_budget_spent`, `rate_limited`, `provider_key_rejected`, ...) beside `detail`, and the site chooses its message by code, never by the wording (`frontend/src/features/ask/chat/errors.ts`). The answer's `citations.not_stated` says whether it reports the documents do not state the fact, checked by `src/retrieval/prompt.py:says_not_stated` beside the rule that asks for that wording. `GET /v1/allowance` adds `max_question_chars`, `max_top_k` and `max_images`, the largest question the caller may send with the server's model, so the site no longer repeats the limits. Migration 0006 adds `documents.name`, `maker` and `literature`, served by `GET /v1/documents` and shown by the site; `scripts.ingest --name --maker --literature` sets them, `write_document` keeps the document row on replace and `copy_document` copies them. The example questions and descriptions stay in `frontend/src/lib/content/parts.ts`. All three API changes are additive. The same day: `evals/shared/corpus_search.py` (moved from `experiments/`, since the pipeline uses it) reads the live search's BM25 constants; `api/limits.py:asker_kind` names who is asking in one place, and an oversized question raises `RequestTooLargeError`; appearance moved to `frontend/src/lib/`, the evidence components import their own CSS, and the Ask stylesheets were checked not to depend on their order.
- 2026-12-05: **One dependency list.** `pyproject.toml`'s main `dependencies` are exactly the API image's packages, and `api/requirements.txt` is their export from `uv.lock` (`api/constraints.txt` is gone, so there is no hand-kept second list). `unstructured[pdf]` is the `ingest` extra (`uv sync --extra ingest`) and `alembic` a dev dependency, so CI installs with a plain `uv sync --frozen` and no skip list for torch and CUDA; `src/ingestion/extract.py` imports `partition_pdf` inside its function for the same reason. CI's image job now also imports the app inside the built image, because a build succeeds even when a package the app imports is missing.
- 2026-12-05: **Exports carry what people call a document.** Each `exports/<source>.json` is now `{"document": {name, maker, literature}, "chunks": [...]}`, so a database rebuilt from `exports/` keeps the names migration 0006 had written only into the existing database. `scripts.ingest --name --maker --literature` writes them into a PDF's new export, and for an existing export replaces its values and saves them back once stored. The six exports were converted mechanically with the `dev` values; their chunks are unchanged.
- 2026-12-05: **MMR leaves the API.** The backend ships one search, hybrid: `RETRIEVAL_SEARCH_TYPE`, `RETRIEVAL_FETCH_K` and `RETRIEVAL_LAMBDA_MULT` are gone, and `search_postgres` takes no search type. MMR stays in the evaluation as its own search, `evals/shared/mmr_search.py` (`python -m evals.pipeline --search mmr`), on the same nearest-chunk query, so its results keep their folder (`<model>-live-mmr`) and can be re-run; the evaluation's pool size is `POOL_K` (20) in `evals/shared/corpus_search.py`. The 2026-12-04 entry above is superseded on this point.
- 2026-12-06: **Embeddings move from watsonx to our Hugging Face Space, same model.** The watsonx free tier ended, and no card goes on any provider. `ibm-granite/granite-embedding-278m-multilingual` now runs in the private Space `mokshmannu/granite-embed` (Gradio on ZeroGPU, the free hardware: sentence-transformers, first-token vector scaled to length 1, inputs cut at 512 tokens). `src/models/embed.py:SpaceEmbeddings` calls it over HTTP with `httpx` (a Gradio call is a POST that queues the job, then a GET that streams its result) and keeps LangChain's `embed_documents`/`embed_query`, so no caller changed. Its vectors match the stored ones (cosine 0.999982 or more on 20 chunks from all six documents), so nothing was re-embedded. `HF_TOKEN` must belong to the account that owns the Space; any other token gets 404. `WATSONX_*`, `EMBEDDING_MODEL`, `EMBEDDING_MAX_INPUT_TOKENS` and `langchain-ibm` are gone; `httpx` moved into the main dependencies. Costs accepted: the Space sleeps after 48 idle hours, a daily free GPU allowance, and a free tier Hugging Face can change. Options in `docs/TRADEOFFS.md`, section 4.
- 2026-12-07: **The library opens the original PDF; visitors no longer see chunks.** Each library card, the home page's document list and its worked example link to `/api/rag/v1/documents/{id}/pdf` in a new tab, and the old `/library/{id}` address answers 308 to that PDF, so links and search results still land somewhere. The chunk view (`frontend/src/features/library/document-chunks.tsx`), `getDocumentChunks`, `documentHref`, the chunk count on the cards and the document pages in the sitemap are gone. The same day, with the owner's approval, the API stopped serving chunks on their own (breaking): `GET /v1/documents/{document_id}/chunks`, `ChunkPage` and `StoredChunk` are removed, because each chunk's summary is internal and nothing on the site called the route. Its one other caller, the golden-set review page (`evals/dataset/review.py`), now reads the chunks from Postgres through `src/db/browse.py:document_chunks`, which returns a whole document (no paging), and is started with `PYTHONPATH=. streamlit run evals/dataset/review.py`. Chunks still reach callers inside query responses, as the evidence of an answer.

## Checkpoints for the current phase

Each checkpoint is a set of small commits. Finish one, let the owner test and push it, then start the next. Items marked "decision" still need the owner's answer before work starts. Status lives here, so update it when a checkpoint is done. Once a checkpoint is done, its full log moves to `docs/HISTORY.md` and a one-line summary stays here.

**Checkpoint 0. Ground rules and docs.** Status: done.
`AGENTS.md`, `docs/TRADEOFFS.md`, `docs/PRODUCT_RESEARCH.md`.

**Checkpoint 1. Repository hygiene.** Status: done (2026-11-14). Stray files and debug writes removed, the API image slimmed to 1.17 GB with an allowlist `.dockerignore`, the LM555 data bug fixed, and every document's `source` renamed to its PDF's file name.

**Checkpoint 2. Backend structure.** Status: done (2026-11-16); tested and merged by the owner. Routers split out of `api/main.py`; one generation path that takes a model (`src/models/llm.py:create_llm`, chosen by provider id); the `/v1` prefix; stable figure URLs `/v1/images/{record_id}/{position}`; the `llm` request object; real HTTP errors; POST streaming; per-model flags for vision, temperature and output budget; one trace per answer; and the `figures` the model saw.

**Checkpoint 3. Pipeline readability and known bugs.** Status: done (2026-11-17); tested and merged by the owner (pull requests 3 and 4). Docstrings everywhere and no banners; `generate.py` split into `prompt.py` and `src/models/llm.py`; streamed token counts and per-model prices fixed; the corpus re-summarized with the local backend; the answer prompt rewritten; tables sent to prompts as Markdown; dependency lists and install docs (README, `CONTRIBUTING.md`, `LICENSE`) sorted out.

**Checkpoint 4. Frontend separation.** Status: done (2026-11-19); tested by the owner. The UI reaches the backend only over HTTP (`GET /v1/providers`, `GET /v1/documents` and a document's chunks); prompt labels `C1` and `IMG1` that cannot collide with a datasheet's figure numbers; citations checked in code (`src/retrieval/citations.py`). The Streamlit dashboard this checkpoint split was removed on 2026-11-30 in favour of the Next.js site.

**Checkpoint 6. Postgres + pgvector.** Status: done (2026-11-24); tested by the owner. Ran before Checkpoint 5 (decided 2026-11-21). Neon replaced Chroma with the same record ids and embeddings, so figure URLs did not change; pgvector returned Chroma's final 5 chunks on all 76 golden-set questions; ingestion writes Postgres; `scripts/copy_document.py` copies a document from `dev` to `production` without re-embedding.

**Checkpoint 5. Evaluation baseline.** Status: done (2026-12-02). An 82-question golden set (text, table, figure, not stated, selection), reviewed by the owner and corrected by an audit against the PDFs; retrieval scoring and a comparison of search strategies (hybrid search finds the answer for 85 to 89% of questions against 63% for the live MMR search); answers recorded and graded locally (79% correct with hybrid search against 62%); and a spec-card prototype that chooses parts on all 6 selection questions. Next step it points to: hybrid search in Postgres. Details in `docs/HISTORY.md` and `docs/TRADEOFFS.md`, section 14.

**Checkpoint 7. Upload and ingest through the API.** This is the product goal of the phase.
- Keep each element's page number and bounding box from `unstructured` (`metadata.page_number`, `metadata.coordinates`) on the chunk. Highlighted citations depend on this, and it cannot be recovered later without re-extracting.
- `POST /documents` uploads a PDF and starts an ingestion job.
- `GET /documents/{id}` reports the job's status.
- Queries can be scoped to one or more documents.
- Research, then decide: the summarizer for new uploads (the Hugging Face credit is gone). Candidates are a hosted multimodal model taking 5 to 6 images per call, a local vision model, and multi-vector embeddings (`docs/TRADEOFFS.md`, section 3).
- Merge the two ingestion entry points into one. Done 2026-11-16 (`scripts/ingest.py` takes PDFs or `exports/` exports); see `docs/HISTORY.md`.
- Parser backend switch (`PARSER_BACKEND=local|hosted`), one adapter that turns local and hosted elements into the same shape, and figure cropping from page renders, because the hosted Parse API returns image boxes but no image bytes (`docs/TRADEOFFS.md`, section 1).

**Checkpoint 8. Semantic cache.**
- Cache answers keyed by question embedding similarity plus an exact match on part numbers. The key also includes the model, `top_k`, and the corpus version, and failures are never cached.
- Optional: a small router model that decides between a cache hit, retrieval, or a direct answer.

**Checkpoint 9. Deployment.** Status: done (2026-12-01); deployed and checked by the owner. The API image runs on Render against the Neon `production` branch, the site runs on Vercel at kicraft.vercel.app through its `/api/rag` proxy, and the deploy steps are in `CONTRIBUTING.md` ("Deploying").

## Later phases (not now)

Recorded so the current work does not block them. Do not start these until the checkpoints above are done.

- **Highlighted citations.** The UI renders the source PDF page (for example with pdf.js) and highlights the exact passage or table cell an answer came from, using the page numbers and bounding boxes kept in Checkpoint 7. This goes further than citing a file name.
- **PCB design agent.** The long-term direction described at the top of this file.

## Things not to do

- Do not start the PCB design agent, MCP servers, web search, or LangGraph work in this phase.
- Do not change public API shapes, delete files, add dependencies, or change models without asking.
- Do not commit `.env` or anything containing a key.
- Do not re-index or re-summarize the corpus without saying so first. It costs API calls and rewrites stored data.
- Do not leave dead code "for later". Delete it; git history keeps it.
