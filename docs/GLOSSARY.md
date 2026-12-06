# Glossary

Plain-language explanations of the technical terms used in this repository. Each entry says what the term means and where it shows up here. Add a term in the same change that first uses it.

## Retrieval and embeddings

**Embedding.** A list of numbers (here 768) that represents the meaning of a piece of text. Texts with similar meaning get vectors that point in similar directions. Here: `src/models/embed.py`, IBM Granite 278M on our Hugging Face Space.

**Cosine similarity.** How close two embeddings are, measured by the angle between them: 1 means the same direction, 0 means unrelated. pgvector ranks chunks by it here (`<=>` is cosine distance, 1 minus the similarity), as Chroma did before.

**Vector store.** A database that stores embeddings and finds the nearest ones to a query embedding. Here: Postgres with pgvector (Chroma until 2026-11-23).

**HNSW (Hierarchical Navigable Small World).** The index that makes nearest-neighbour search fast. It builds a layered graph of vectors and walks it towards the query instead of comparing against every vector. The result is approximate but very close to exact. pgvector offers it; with a few hundred chunks this project compares every row instead, which is exact and fast enough.

**MMR (Maximal Marginal Relevance).** A way to pick results that are relevant to the question but different from each other. Here it fetches the 20 nearest chunks and keeps 5 (`top_k`), so the prompt does not get five copies of the same table. `src/retrieval/search.py`.

**Hit rate.** The share of evaluation questions for which retrieval returned at least one chunk that holds the answer, counted within the first k results ("hit rate at 5"). `evals/graders/code/retrieval.py`.

**MRR (Mean Reciprocal Rank).** The average over questions of 1 divided by the rank of the first correct result: 1 when it is first, 0.5 when second, 0 when it is missing. Unlike the hit rate, it rewards finding the right chunk near the top. `evals/graders/code/retrieval.py`.

**top_k.** How many chunks retrieval returns for a question. Here every returned chunk's text and tables go into the prompt, so `top_k` is also the model's context size. Default `RETRIEVAL_K` = 5; a request can override it.

**Image cap (`max_images`).** The most figures sent to the model per question, taken in chunk order. Images cost far more input tokens than text, so this is the main cost control. Default `GENERATION_MAX_IMAGES` = 3; 0 sends every image.

**Search type.** How chunks are picked for one question. The API runs one, `hybrid`, which merges an embedding ranking and a BM25 keyword ranking with RRF (`src/retrieval/search.py`). The evaluation can also run `mmr`, the live search before it, which returns k relevant but varied chunks from the nearest ones (`evals/shared/mmr_search.py`).

**lambda_mult.** MMR's balance between relevance and variety: 1 ranks by relevance alone, 0 by difference from the chunks already picked. LangChain's default is 0.5.

**Score threshold.** The minimum relevance score a chunk must reach to be returned. With cosine distance the score is 1 minus the distance. Unlike top-k it can return nothing, which is useful for "not in the documents" answers but needs tuning.

**Re-ranker.** A second, slower model that rescores retrieved candidates against the question, reading both together (a cross-encoder). The usual pattern retrieves 20 to 100 candidates and keeps the best 3 to 10. Not used here yet.

**Hybrid search.** Running a keyword search and a vector search together and merging the results. Keyword search catches exact tokens such as `TLV1117-33` or `VREF` that embeddings blur. The live search since 2026-12-03: pgvector and BM25 in Postgres, merged with RRF. `src/retrieval/search.py`.

**RRF (Reciprocal Rank Fusion).** A simple way to merge two ranked lists: each result scores `1 / (k + rank)` in every list it appears in, and the scores are added. It needs no tuning of score scales, which is why hybrid search usually uses it. `src/retrieval/search.py:reciprocal_rank_fusion`.

**AUC (area under the ROC curve).** How well a score ranks two groups apart: the chance that a randomly chosen good item scores higher than a randomly chosen bad one. 0.5 is a coin toss, 1 is perfect. Used to test whether a judge's scores follow what is known about each answer. `docs/TRADEOFFS.md`, section 14.

**Cross-validation.** Testing a tuned setting on questions it was not tuned on: the questions are split into groups (folds), the setting is fitted on all but one group and scored on the one left out, and this rotates until every question has been left out once. A setting that scores well only on the questions it was fitted on has memorised them (overfitting). Used to test learned retrieval weights, `docs/TRADEOFFS.md`, section 14.

**Bootstrap interval.** A range for a measured difference built by redrawing the questions at random, with replacement, thousands of times and recomputing the difference each time; the middle 95% of the results is the 95% interval. When it stays above zero, the lead is unlikely to come from which questions happen to be in the set. `evals/shared/stats.py:paired_difference`.

**Corpus fingerprint.** A short hash of every stored chunk (text, tables, summary, figure paths and embedding). It changes when any chunk is corrected, re-embedded, added or removed, so a saved evaluation result can name the corpus it was made on and be redone when that changes. `evals/experiments/corpus_search.py:Corpus.fingerprint`.

**LLM judge.** A model that scores another model's answer. Here a local Qwen3.5-4B grades each answer as correct, partial or incorrect against the golden set's expected answer (reference-based grading), which small models do far better than scoring an answer with nothing to compare it to. `evals/graders/model/answer_judge.py`.

**Code grader and model grader.** Two kinds of evaluation check. A code grader is a rule written as code (was a relevant chunk retrieved, does the answer contain `1.25 V`): free, and the same result on every run. A model grader is an LLM judge, used only where a rule cannot decide (does the answer agree with the reference?); it can be wrong, so it is compared with the code graders and a person reads the disagreements. The owner's review of the golden set is the third, human, judge. `evals/graders/code/` and `evals/graders/model/`.

**Evaluation pipeline and configuration.** The evaluation as one command (`python -m evals.pipeline`) running fixed stages in order: retrieval, answers, grade, report. A configuration is the answer model plus a search, with its own folder of latest results in `evals/results/`, so the results of two configurations never mix and a rerun redoes only what changed.

**Run manifest.** The `manifest.json` in a results folder: for each stage, when it ran, at which commit, and on which version of the golden set and the corpus, so any number in a report can be traced to what produced it.

**Spec card.** A part's ratings per variant (input and output voltage, current, headroom, efficiency, temperature range), extracted once from its datasheet with the chunk each value came from, so choosing a part is arithmetic over numbers rather than a text search. `evals/experiments/select_parts.py`.

**HyDE (Hypothetical Document Embeddings).** Asking an LLM to write a passage that would answer the question, then searching with that passage's embedding instead of the question's, because a passage looks more like the stored chunks than a question does. The passage may be wrong; it is only used to search. `evals/experiments/compare_retrieval.py`.

**Query rewriting and Query2doc.** Rewriting asks an LLM to turn the question into a better search query; it can drift away from what was asked. Query2doc keeps the original question and appends the generated text, which keeps the question's own words in the search. `evals/experiments/compare_retrieval.py`.

**BM25.** The standard keyword ranking: a chunk scores for each query word it contains, more for rare words, with repeats and long chunks damped. Good at exact part numbers and terms that embeddings blur. Computed in SQL over each chunk's `search_words` (`src/retrieval/search.py:keyword_chunks`); the evaluation's in-memory copy is `evals/experiments/corpus_search.py`.

**tsvector.** Postgres's type for the words of a text: each distinct word with the positions it appears at, so a word's count is its number of positions. `chunks.search_words` holds one per chunk.

**GIN index (Generalized Inverted Index).** An index that maps each word to the rows containing it, like the index at the back of a book. It lets keyword search read only the chunks that share a word with the question instead of every chunk. `chunks_search_words`, migration 0002.

**Generated column.** A column whose value Postgres computes from other columns of the same row on every insert or update; it cannot be written directly. `chunks.search_words` and `search_length` are generated from the summary, text and tables, so ingestion and copies never need to fill them and they cannot fall out of step.

**Multi-vector embeddings.** Storing more than one vector per chunk (for example one for the raw text and one for the summary) and matching a question against any of them. Better recall, more storage.

**Vision (multimodal) model.** A model that accepts images in the prompt as well as text. `supports_vision` in `config/providers.py` records it per model; a text-only model is sent no figures (`src/models/llm.py:accepts_images`).

**Temperature.** How random a model's word choice is. At 0 it always picks the most likely next token, so answers repeat; higher values vary more. Some models fix it: Gemini 3.5 Flash-Lite, the default here, ignores it, which is why `accepts_temperature` exists in `config/providers.py`.

**OpenAI-compatible API.** A provider that accepts the same HTTP requests as OpenAI's chat API at its own address. Groq and the Hugging Face router are, so one client (`ChatOpenAI` with a different `base_url`) serves all three. The provider's `protocol` field records this.

**Generator.** A Python function that contains `yield`. Calling it runs nothing; it returns an iterator, and each `next()` runs the body up to the next `yield` and hands back that value. Here `generate_answer_stream` yields answer tokens one at a time, so the API can forward each token as soon as the model produces it, and `answer_query_stream` yields events: the chunks first, then tokens, then usage.

**Dataclass.** A Python class declared with `@dataclass`, which writes the constructor, equality and printing from a list of typed fields. `src/chunk.py:Chunk` is one: ingestion and every step of the query path pass chunks as `Chunk(record_id, source, chunk_id, summary, raw_text, tables_html, image_paths, regions)`, so a reader sees what a chunk holds and a typo in a field name fails at once, where a string key in a metadata dict would silently read nothing. `frozen=True` makes the fields read-only after creation.

**LangChain `Document`.** LangChain's standard text container: `page_content` (the text) plus a free-form `metadata` dict. LangChain's vector stores, text splitters, retrievers and rerankers take and return lists of them. This project uses its own `Chunk` dataclass instead and converts only at the edge where a LangChain component needs Documents; today that is just the trace layout in `src/retrieval/search.py:_trace_documents`. Why, and what the one-line adapter looks like: [TRADEOFFS.md, section 2](TRADEOFFS.md#the-chunk-type-our-chunk-not-langchains-document).

**LangSmith trace (run).** LangSmith records each call to a function decorated with `@traceable` as a run, with its inputs, outputs and timing; runs started inside another run nest under it, and the whole tree is one trace. Here every query is one `AnswerQuery` run with `RetrieveChunks` and `GenerateAnswerStream` under it, and LangChain's own model run (for example `ChatGoogleGenerativeAI`, with tokens and cost) under that. When the decorated function is a generator, the run stays open until the last item and `reduce_fn` turns the yielded items into its output. `src/retrieval/generate.py`.

**Run type.** The kind LangSmith files a run under: `chain` for a step of our own, `retriever` for retrieval, `llm` for a model call. Only `llm` runs get model, token and cost columns, so only the real model call (LangChain's run) uses it here.

**reduce_fn.** An argument to `@traceable` for generator functions: it receives everything the generator yielded and returns what the run records as its output. Here it joins the tokens into the answer.

**Factory.** A function whose job is to build and configure an object, so callers ask for what they need instead of assembling it. Here `src/models/embed.py` builds the embedding client and `src/models/llm.py` builds chat clients.

## Ingestion

**Partitioning.** Splitting a PDF into typed elements (`Title`, `NarrativeText`, `Table`, `Image`, and so on). Here: `unstructured`, `src/ingestion/extract.py`.

**hi_res strategy.** The `unstructured` mode that renders each page as an image and runs a layout detection model on it to find tables and figures. Accurate but slow and heavy, which is why production uses the hosted API.

**Page decoration.** What is printed on every page rather than written about the content: the running header (part numbers, document number, revision date), the footer, page numbers and the vendor logo. `src/ingestion/extract.py:remove_page_decoration` drops it before chunking. Headers and footers go by the type `unstructured` gives them; an image is a logo when its OCR text is short (6 words or fewer) and either repeats on 3 or more pages or contains a vendor name from `PDF_LOGO_WORDS` (OCR sometimes reads only part of a logo, such as "instruments").

**Merged cells (rowspan, colspan).** An HTML table cell can cover several rows (`rowspan`) or columns (`colspan`), as a "MIN/TYP/MAX" header often does in a datasheet. Markdown tables cannot merge cells, so `src/tables.py:table_to_markdown` repeats a merged value in every cell it covers, and stops a `rowspan` at the end of its section (`thead`, `tbody`), as a browser does. Tables are stored as HTML and turned into Markdown only for prompts, where they take about 30 percent fewer tokens.

**Chunking by title.** Grouping elements into chunks that start at each section heading, so a chunk follows the document's own sections. `src/ingestion/chunking.py`.

**Coordinates (bounding box).** The rectangle an element occupies on its page. `unstructured` reports it as four corner points plus the coordinate system (for example `PixelSpace` with the page rendered at 2975 x 3850). Each chunk stores one box per element it was built from as a `Region` (`src/chunk.py`), divided by the page image's size so it runs from 0 to 1 whatever size the page is drawn at (`src/ingestion/chunking.py:chunk_regions`, the `chunks.regions` column). Needed for cropping figures and for highlighted citations.

**Enrichment (summary).** A vision model's written description of a chunk, including its tables and figures. The summary is what gets embedded; the original is what the answer is built from.

**Summary server.** The server that writes the summaries during ingestion: a model on this machine run by `mlx_vlm.server` (`SUMMARY_BASE_URL`). A Hugging Face hosted backend was removed on 2026-12-04. See [OpenAI-compatible API](#api-and-serving).

**MLX and mlx-vlm.** MLX is Apple's array library for Apple silicon; it runs models on the Mac's GPU using the memory the CPU and GPU share. `mlx-vlm` runs vision language models on it, and `python -m mlx_vlm.server` serves one over the OpenAI chat protocol at `http://127.0.0.1:8080/v1`.

**Quantization (4-bit).** Storing a model's weights in fewer bits than the 16 they were trained in. A 4-bit, 4-billion-parameter model needs about 2.5 GB instead of 8 GB, at a small cost in quality; this is what lets it run on a 16 GB laptop.

**Retry with exponential backoff.** After a failed call, wait and try again, doubling the wait each time (for example 0.5 s, 1 s, 2 s), so a busy or restarting server gets time to recover. The OpenAI client does this itself for timeouts, connection errors, 429 and 5xx.

**Optional dependency (extra).** A group of packages installed only on request, declared under `[project.optional-dependencies]` in `pyproject.toml`. `uv sync --extra ingest` adds `unstructured[pdf]` and `--extra local` adds `mlx-vlm`; a plain `uv sync` leaves them out (and removes them if present). An environment marker (`sys_platform == 'darwin' and platform_machine == 'arm64'`) also keeps it off machines that cannot run it.

**Dependency group.** Packages needed to work on the project but not to run it, declared under `[dependency-groups]` in `pyproject.toml`. The `dev` group holds `pytest`, `httpx` and `alembic`; `uv sync` installs it by default.

**Lock file (`uv.lock`).** The exact version of every package, direct and indirect, that `uv` resolved from the ranges in `pyproject.toml`. `uv sync` installs exactly those versions, so every machine gets the same environment; `uv lock` updates the file after `pyproject.toml` changes.

**Requirements file (`api/requirements.txt`).** A pip file listing packages with exact versions, exported from `uv.lock` with `uv export` for `pyproject.toml`'s main dependency list. The Docker image runs `pip install -r api/requirements.txt`. Without exact versions pip picks the newest release within each range on the day of the build, so production could run code the tests never saw.

**Repetition penalty.** A sampling setting above 1.0 that makes a token less likely once it has appeared, which stops small models looping on the same line.

## Database

**Postgres and pgvector.** Postgres is a relational database: tables of rows with typed columns, queried with SQL. pgvector is an extension that adds a `vector(n)` column type and distance operators, so the same database stores chunks and searches their embeddings. Here `<=>` (cosine distance) ranks chunks, matching the Chroma collection. `src/db/schema.py`.

**SQLAlchemy Core.** The part of SQLAlchemy that describes tables as Python `Table` objects and builds SQL from them, without the ORM's classes and sessions. Queries stay close to the SQL they produce. `src/db/schema.py`.

**JSONB.** Postgres's column type for JSON, stored parsed rather than as text, so it can be indexed and queried by key when needed. `chunks.regions` is one: a list of boxes always read with its chunk and never searched, so one column is simpler than a table with a row per box (migration 0005).

**Migration (Alembic).** A versioned script that changes the database schema, kept in git like code. Alembic records the applied version in an `alembic_version` table; `alembic upgrade head` runs the scripts not yet applied, `downgrade` runs their `downgrade()` to undo them, and `alembic check` compares the database with the tables in `src/db/schema.py`. `migrations/`.

**Connection pooler.** A server between clients and Postgres that lets many clients share a few database connections, because each Postgres connection costs memory. Neon's pooler (PgBouncer, the host with `-pooler`) works per transaction, so session features such as prepared statements do not carry over; migrations and bulk copies use the direct host instead. `DATABASE_URL` and `DATABASE_URL_DIRECT`.

**Engine (connection pool).** SQLAlchemy's object for one database: it opens connections when code asks for one, keeps a few open for reuse, and hands them out again, so a request does not pay for a new TLS connection each time. Created once per process (`src/db/connection.py:create_db_engine`).

**Transaction.** A group of SQL statements that succeed or fail together: `COMMIT` keeps all of them, `ROLLBACK` (or any error) keeps none. `engine.begin()` opens one and commits when its block ends. Ingestion replaces a document inside one, so a failure never leaves half a document.

**Foreign key and ON DELETE CASCADE.** A foreign key says a column must hold the id of a row in another table (`chunks.document_id` points at `documents.id`). `ON DELETE CASCADE` makes deleting that row also delete the rows that point at it, so deleting a document removes its chunks and their figure rows.

**Advisory lock.** A lock on a number the application chooses, not on a table or row; Postgres only makes sure one transaction at a time holds it. `pg_advisory_xact_lock(n)` waits until it is free and releases it when the transaction ends, so it also works through a transaction pooler. Saving a chat's first question holds one keyed by the owner while it counts their chats, so two first questions sent at once cannot both pass the chat limit (`src/db/chats.py:save_turn`).

**Prepared statement.** A query the server parses once and runs many times. psycopg 3 prepares repeated queries automatically, but a transaction pooler such as PgBouncer may run the next transaction on another server connection that never saw it, so `create_db_engine` turns this off (`prepare_threshold=None`).

**Neon branch.** A copy of a Neon database that shares storage with its parent until either changes, so it is created instantly. Here `dev` is where migrations, live checks and ingestion changes are tried; `production` is what the deployed API reads.

## API and serving

**Authentication and authorization.** Authentication answers "who is this?" (here: a valid Clerk session token names the user); authorization answers "may they do this?" (here: a user may ask while today's questions are not spent). A failed authentication is 401, a refused but authenticated request 403, or 429 when the refusal is a rate limit.

**JWT (JSON Web Token).** A compact signed message: a header, a set of claims (who, issued by whom, for which site, valid until when) and a signature, each base64-encoded and joined by dots. Anyone can read the claims; only the holder of the private key can produce a signature that verifies, so the claims cannot be forged or edited. Clerk's session tokens are JWTs signed with RS256 (RSA). `api/auth.py`.

**JWKS (JSON Web Key Set).** The list of public keys an issuer publishes at a fixed URL (`<issuer>/.well-known/jwks.json`) so anyone can verify its tokens. A token's header names its key with `kid`. PyJWT's `PyJWKClient` downloads and caches the set. `api/auth.py:build_verifier`.

**Bearer token.** A token sent as `Authorization: Bearer <token>`: whoever bears it is treated as its owner, so it must travel only over HTTPS and expire soon (Clerk's last about a minute). The site's `/api/rag` proxy adds it on the server side.

**Session token claims (`iss`, `azp`, `sub`, `exp`, `nbf`).** `iss` names the issuer (the Clerk instance), `azp` the site the token was issued to, `sub` the user, `exp` and `nbf` when it stops and starts being valid. `api/auth.py` rejects a token if any of them is wrong.

**Upsert.** An insert that updates the existing row instead when the key already exists (`INSERT ... ON CONFLICT ... DO UPDATE`). Here it creates a user's row for the day or adds a reservation to it, and its `WHERE` stops once the day's budget is spent, so checking and counting are one atomic statement. `src/db/quota.py:reserve_tokens`.

**Rate limiting.** Refusing requests beyond a set rate, so one caller cannot run up costs or crowd out others. The refusal is HTTP 429 Too Many Requests. `api/limits.py`.

**Token bucket.** A rate-limiting rule: each caller has a bucket holding up to N requests, refilled at a steady rate; a request takes one, and an empty bucket means 429. Short bursts pass, the long-run rate is capped. The tokens here are permits, not model tokens. `api/limits.py:TokenBucket`.

**Leaky bucket.** A related rule that queues requests and lets them out at a fixed rate, smoothing traffic instead of refusing it. Not used here; see `docs/TRADEOFFS.md`, section 16.

**Token budget.** The model tokens (input plus output) a user may spend per day with the server's key. `src/db/quota.py` reserves a typical answer's tokens when a question starts and swaps them for the real count when it ends.

**Retry-After.** An HTTP response header saying how many seconds to wait before trying again; sent with every 429 here.

**Guest question.** A question from a visitor who has not signed in. The site lets them ask a few (2 per browser, 10 per network a day) before asking them to sign in, so they can see an answer first. The site's proxy names the guest's browser by a random id in a cookie and vouches for it with a shared secret, so only the site can let guests in. `api/limits.py`, `src/db/quota.py`.

**HttpOnly cookie.** A cookie the browser sends with every request to the site but never shows to the page's JavaScript, so a script injected into the page cannot read or copy it. The guest id is kept this way.

**Allowance.** What a visitor has left to ask today, as the site shows it: a percentage of the daily budget for a signed-in member, the free questions left for a guest. Token counts are never sent, because they would show how large the prompt is. `GET /v1/allowance`.

**Lifespan.** The FastAPI hook that runs code once when the server starts and once when it stops. Here it builds the embedding client and the database engine a single time instead of per request. `api/main.py`.

**Router (`APIRouter`).** A FastAPI object that collects endpoints in a module that does not have the app. `@router.get(...)` only records a route; `app.include_router(router)` copies the routes into the app, adding the router's `prefix` and `tags`. Here: one router per file in `api/routers/`.

**API versioning.** Putting a version in every path (`/v1/query`) so the API can change shape later under `/v2` while existing clients keep using `/v1`. Here the prefix is added once, in `api/main.py`'s `include_router(..., prefix="/v1")`; `/` and `/health` stay unversioned so probes never need a new URL.

**Path parameter.** A `{name}` part of a route's path, such as `{position}` in `/v1/images/{record_id}/{position}`. FastAPI passes it to the function parameter with the same name and converts it with that parameter's type hint, returning 422 when the conversion fails.

**Query parameter.** A `name=value` pair after the `?` in a URL, such as `?offset=50&limit=50`. FastAPI passes it to the function parameter with the same name, converts it with its type hint, and checks its limits (`Query(ge=1, le=200)`), returning 422 when either fails.

**Pagination (offset and limit).** Returning a long list in pages. The client sends `offset` (how many items to skip) and `limit` (how many to return), and the response says `total`, so the client knows when it has everything. A page past the end is simply empty. The alternative, cursor pagination, hands back an opaque "continue from here" token instead; it suits huge or fast-changing lists, where an offset can skip or repeat items when rows are inserted. Here a document's chunks are few and change only on re-ingestion, so offset and limit are enough. `GET /v1/documents/{document_id}/chunks`.

**Record id.** The id each stored chunk gets when it is stored (the first 310 came from Chroma, new ones from ingestion), kept as `chunks.id` in Postgres, a random UUID such as `004ca22b-a528-444e-9c0e-27c8b5858ff5`. It never changes while the record exists, so figure URLs contain it (`/v1/images/{record_id}/{position}`). Not the same as `chunk_id`, which is only the chunk's position in one response.

**Path traversal.** An attack where a request smuggles `..` or an absolute path into something the server turns into a file path, to read files outside the intended folder. The image route avoids it twice: the URL names a record, not a file, and the stored path must still resolve inside `IMAGES_DIR` (`src/figures.py:figure_file`).

**Cache-Control.** A response header that tells browsers and proxies how long they may reuse a response without asking again. Figures are sent with `public, max-age=86400` (anyone may cache them for a day), which is safe because a record's figures never change. `FileResponse` also sends `ETag` and `Last-Modified`, so a client can check cheaply whether its copy is still current.

**MIME type (media type).** A standard label for a kind of content, such as `image/jpeg` or `application/json`, registered with IANA. The server sends it in the `Content-Type` header so the client knows how to read the bytes.

**OpenAPI.** A standard JSON description of an HTTP API: its paths, parameters, request and response shapes, and examples. FastAPI generates it from the routes and Pydantic models and serves it at `/openapi.json`.

**Swagger UI.** The interactive page at `/docs` that FastAPI builds from the OpenAPI schema, where each endpoint can be tried in the browser. Its Examples dropdown comes from `Body(openapi_examples=...)`; here those examples live in `api/openapi_examples.py`.

**Range request (206 Partial Content).** An HTTP request that asks for only part of a file, with a header such as `Range: bytes=0-65535`. The server answers 206 with those bytes and a `Content-Range` header saying which part of how many it sent, and advertises support with `Accept-Ranges: bytes`. PDF viewers such as pdf.js use it to fetch only the pages on screen instead of the whole file. The object storage that holds the PDFs answers it for the links `GET /v1/documents/{document_id}/pdf` hands out.

**Object storage (S3-compatible).** A service that stores files ("objects") under names ("keys") in a bucket and serves them over HTTP, priced per GB stored and downloaded. Amazon S3 defined the protocol, and Backblaze B2, Cloudflare R2 and others speak it, so one client (`boto3`) and the same code work with any of them; only the `STORAGE_*` settings change. Here the original PDFs are `pdfs/<source>.pdf` in a private Backblaze B2 bucket.

**Signed (presigned) link.** A URL to a private object that carries its own permission: the bucket, the key and an expiry time, plus a signature computed from them with the secret key. The storage service recomputes the signature on each request and refuses a changed or expired link, so a private file can be handed to a browser for a few minutes without sharing the key. Signing happens on our side without any network call. `src/pdfs.py:pdf_link`, valid for `PDF_LINK_SECONDS` (15 minutes).

**CORS (Cross-Origin Resource Sharing).** The browser rule that a page's own code may read a response from another site only if that site allows it with an `Access-Control-Allow-Origin` header. A link that merely opens a PDF needs no permission, but pdf.js reads the file's bytes to draw on it, so the bucket's CORS rules name the site's origins, the `Range` header and the headers it may expose. Publishers' own PDF links send no such header, which is one reason the PDFs are served from our bucket.

**SSE (Server-Sent Events).** A way for a server to send a stream of small messages over one HTTP response. Used to stream the answer token by token from `/v1/query/stream`.

**Event loop.** The single thread that runs all `async` endpoints in FastAPI. Blocking work on it stalls every request, which is why synchronous LangChain calls run in `asyncio.to_thread`.

**Multipart form data.** The HTTP body format for uploading files together with form fields. The hosted Parse API and the planned `POST /v1/documents` both use it.

**202 Accepted.** An HTTP status meaning "the request was accepted and will finish later". Used for long jobs such as ingestion, with a status URL to check.

**HTTP status code.** The three-digit number at the start of every HTTP response that says how it went, before anyone reads the body: 2xx succeeded, 4xx means the caller must change the request, 5xx means the server or something behind it failed. Clients, retries, proxies and uptime probes all act on it, which is why a failure must never be a 200. The codes this API uses are below; every error body is `{"detail": "..."}`.

**422 Unprocessable Content.** The request was well-formed JSON but its content is wrong. FastAPI returns it when a body fails the Pydantic model (for example `top_k` 31); here `/v1/query` also returns it when its `llm` object names a provider or model not in the catalogue. The body lists each failing field as `{type, loc, msg}`; the rejected value (`input`) is dropped, see [Request validation error](#request-validation-error).

**500 Internal Server Error.** Something failed that the code did not expect. Here the caller gets only `"Internal server error"` and the traceback goes to the log, because error text can expose file paths and library internals.

**502 Bad Gateway.** The server was acting for another server (here the model provider) and did not get a usable answer from it: the provider raised an error, or it returned no answer text. It tells the caller our service is fine but the upstream failed, so retrying later, or with another model, may work.

**503 Service Unavailable.** The server cannot handle requests right now. Here: the database could not be reached. Uptime probes such as Render's health check treat it as "not healthy".

**Exception handler.** A function registered with `@app.exception_handler(SomeError)` in `api/main.py`. When a route raises that error and nothing catches it, FastAPI calls the handler, which turns it into a response. Routes can then just raise, and the mapping from error to status code lives in one place.

**SecretStr.** A Pydantic string type for secrets. Printing, logging or dumping a model that holds one shows `**********`; only `.get_secret_value()` returns the real text. `llm.api_key` in `api/schemas.py:LLMSettings` is one, and `api/routers/query.py:query` unwraps it once, to build the chat model.

<a id="request-validation-error"></a>**Request validation error.** What FastAPI raises when a request body does not match its Pydantic model (a missing field, a number out of range). Its default handler answers 422 and, for each error, includes `input`, the value that failed. For a missing `llm.model` that value is the whole `llm` object, API key included, so `api/main.py:invalid_request` drops `input` and keeps `type`, `loc` (where in the body) and `msg`.

**finish_reason.** Why the model stopped writing, reported with the last streamed chunk: `stop` (done), `length` (OpenAI-style providers) or `MAX_TOKENS` (Gemini) when it hit `max_tokens`, or a safety reason. A reply with no text and `length` means reasoning used up the whole budget. `src/retrieval/generate.py:_empty_answer_error`.

## Docker and deployment

**Image.** A read-only snapshot of a filesystem plus a start command. `docker build` produces it from the `Dockerfile`; `docker run` starts a container from it. Here: `multimodal-rag-api`.

**Layer.** One step of the `Dockerfile` (`RUN`, `COPY`) stored as a diff on top of the previous step. Docker reuses a layer when its inputs did not change, which is why `api/requirements.txt` is copied and installed before the code: a code change does not reinstall the packages.

**Build context.** The folder `docker build` sends to the Docker engine (the `.` at the end of the command). `COPY . .` can only copy files that are in the context.

**.dockerignore.** A file listing paths to leave out of the build context. Here it is an allowlist: `*` ignores everything and the `!` lines re-include `api/`, `src/`, `config/`, and `dbv2/` (the API dependency list, `api/requirements.txt`, comes in with `api/`).

**Allowlist and denylist.** An allowlist names what is permitted and rejects the rest; a denylist names what is rejected and permits the rest. An allowlist is safer by default, because something new is left out until someone adds it.

**Container.** A running process started from an image, isolated from the host with its own filesystem, network, and process list. It is not a virtual machine: it shares the host's kernel. Anything written inside it is lost when it is removed, unless it is written to a volume.

**Dockerfile.** The recipe `docker build` follows to produce an image: one instruction per line, run top to bottom. Here: `Dockerfile` at the repository root.

**Base image (`FROM`).** The image a Dockerfile starts from. Here `python:3.13-slim`: Debian with Python 3.13 and few system packages. `slim` is smaller than the full image and, unlike `alpine`, can install ordinary prebuilt Python wheels.

**Tag.** The label after the colon in an image name (`multimodal-rag-api:latest`, `python:3.13-slim`). A tag can be moved to a newer image; a digest (`@sha256:...`) names one exact image forever.

**Registry.** A server that stores images so other machines can pull them. Docker Hub is the default one. `docker push` uploads, `docker pull` downloads, and only layers the other side lacks are transferred.

**Layer cache.** Docker reuses a layer from the previous build when the instruction and its input files are unchanged. The first changed layer and every layer after it are rebuilt, so instructions go from least often changed (system packages, dependencies) to most often changed (application code).

**`RUN`, `COPY`, `ENV`, `WORKDIR`.** Build-time instructions. `RUN` executes a command and saves the result as a layer. `COPY` brings files from the build context into the image. `ENV` sets an environment variable for later instructions and for the running container. `WORKDIR` sets the folder later instructions and the start command run in (`/app` here).

**`CMD` and `ENTRYPOINT`.** What the container runs when it starts. `CMD` is the default and is replaced by any arguments given to `docker run`; `ENTRYPOINT` is fixed and receives those arguments. Here `CMD` starts `uvicorn`.

**Exec form and shell form.** `CMD ["uvicorn", "api.main:app"]` (exec form) starts the program directly. `CMD uvicorn api.main:app` (shell form) starts `sh -c` with the program under it. Only a shell expands `${PORT}`, which is why the `CMD` here calls `sh -c` explicitly.

**PID 1.** The first process in a container. `docker stop` sends it `SIGTERM` and kills the container after 10 seconds if it has not exited. If PID 1 is a shell that does not pass the signal on, the server never gets the chance to shut down cleanly.

**`EXPOSE`.** A note in the image saying which port the server listens on. It opens nothing by itself; `docker run -p 8000:8000` (host port, then container port) does the publishing.

**`HEALTHCHECK`.** A command Docker runs inside the container on a timer; exit code 0 marks the container `healthy`. Here it requests `/health`. Hosting platforms often ignore it and use their own health check setting.

**Environment file (`--env-file`).** A file of `NAME=value` lines that `docker run` turns into environment variables in the container. Docker takes each line literally, so quotes become part of the value. It keeps secrets out of the image, which anyone who can pull the image could otherwise read.

**Volume.** A folder that lives outside the container's own filesystem and survives when the container is removed. Not used here: the data lives in Postgres on Neon, and the figure files are baked into the image.

**Multi-stage build.** A Dockerfile with several `FROM` lines. An early stage holds compilers and build tools, and the final stage copies only the finished result out of it, so the tools never reach the shipped image.

## Testing

**Fixture.** A pytest function that prepares something a test needs and cleans it up afterwards. A test asks for it by naming it as an argument. Here `backend` and `client` in `tests/api/conftest.py`.

**Monkeypatch.** pytest's built-in fixture for temporarily replacing an attribute, such as a function inside a module, for one test. It puts the original back when the test ends. Here it swaps the database reads, the embedding client and the LLM builders for fakes.

**Fake (test double).** A small stand-in object that behaves like the real dependency for the few methods the code calls. `_FakeRetriever` has only `invoke`, and `_FakeLLM` has only `stream`.

**Protocol.** A Python type (`typing.Protocol`) that names the methods an argument must have, without making callers inherit from anything. `src/retrieval/search.py:Retriever` says a retriever is anything with `invoke(query) -> list[Chunk]`: `PostgresRetriever` matches it, and so do the test fakes, and a type checker can check both.

**Mock transport.** An `httpx` feature that answers HTTP requests from a Python function instead of the network. The OpenAI SDK sends its requests through `httpx`, so `tests/retrieval/test_trace_structure.py` gives a real `ChatOpenAI` client a mock transport: the client, LangChain's tracing and the SDK's logs are all real, but nothing leaves the machine.

**TestClient.** FastAPI's in-process HTTP client, built on `httpx`. It sends real requests to the app without starting a server or opening a port. Used inside `with`, it also runs the app's lifespan.

**Characterization test.** A test that records what the code does now, including behaviour known to be wrong, so a refactor can prove it changed nothing. When the defect is fixed, the test is updated in the same change. The known-defect tests in the API tests (now `tests/api/`) (a 200 for a failing store, an apology for a failing provider, a 500 for an unknown model) were examples until commit 6a fixed those status codes.

**Marker.** A label on a test (`@pytest.mark.live`) that lets a run select it or leave it out with `-m`. Markers are registered in `pyproject.toml`. Here `live` tests are skipped unless the run uses `-m live`.

**CI (continuous integration).** A service that runs the checks on a fresh machine every time code is pushed, so a broken test shows up on the commit that broke it rather than whenever someone next runs the suite. Here it is GitHub Actions, configured in `.github/workflows/ci.yml`: each job starts an empty Linux machine, checks out the repository, installs the locked dependencies, and runs one set of commands (backend tests, frontend typecheck and build, the API image build). A job that ends in an error marks the commit with a red cross on GitHub.

## Design prototype

**Exploded view.** An illustration that separates an assembly into layers so the viewer can see how the parts fit together. The KiCraft prototype lifts the connectors, chips, and other fitted parts off a PCB.

**Scroll-driven animation.** An animation whose position comes from how far the reader has scrolled. In the prototype, scrolling first tips the board toward the reader, then separates its components. Scrolling back reassembles it.

**Scroll snapping.** A browser feature that lets a scrolling area settle at the edge of a nearby item. The homepage uses it in the sideways feature row on smaller windows and with reduced motion.

**Animation timeline.** A schedule of changes. Seeking to a time reads the values at that point. KiCraft uses scroll distance to sample the board's tilt, copper reveal and lift from one timeline.

**Motion path.** A line or curve that gives a moving element its position. The marker on the LM555 figure follows a path measured from the original datasheet curve.

**Reduced motion.** An operating-system preference that asks applications to minimize animation. The prototype opens figures directly and shows the chosen graph reading immediately when this is on.

**Motion easing.** A way to control how quickly a visible position approaches its target. The homepage moves a fraction of the remaining distance as time passes, so the board tilt and wordmark light settle gradually.

**Pointer capture.** A browser feature that keeps mouse, touch, or pen events going to the element where the gesture began. The board can widen under a sideways drag while continuing to receive that drag.

**Animation stagger.** A series of small differences in when individual objects start to move. KiCraft uses distance from the USB-C connector to decide the order that components lift.

**Wordmark.** A logo made from the brand name itself. In the prototype, the KiCraft lettering has a gradient that shifts with scroll position or follows the pointer.

**Web Animations API.** A browser interface that animates an element between given styles over a set time. The prototype uses it for the evidence tabs and to expand figures from their thumbnails.

**WebGL.** The browser interface that draws 3D geometry. The prototype gives it triangles for each PCB component and updates their positions as the page scrolls.

**Shader.** A small program that decides where the graphics hardware draws geometry or what color it gives each visible pixel. The PCB scene uses a shader pass to record what blocks a light and another to shade the board and components.

**Copper mask.** An image that marks where the copper traces run. KiCraft stores the top and reverse routes in separate color channels so the shader can light each layer while the board moves.

## Next.js frontend

**App Router.** The Next.js convention that uses folders under `frontend/src/app/` as URL segments. A `page.tsx` renders a page and a `route.ts` responds to HTTP requests.

**Server rendering.** Building the page's HTML on the server. KiCraft prerenders the homepage during the build and renders the library from the FastAPI catalogue when requested. A browser or search crawler can read that content as soon as it receives the HTML.

**Hydration.** React attaching browser behavior to server-rendered HTML. The carousel buttons and chat composer become interactive once their client code starts.

**Same-origin relay.** A server route that forwards a browser request to a separate service. KiCraft's browser calls its own Next.js origin. Next.js forwards the selected route to FastAPI and passes back the response.

**Canonical URL.** The preferred public address for a page. KiCraft uses the configured site origin when emitting these addresses.

**Open Graph.** Metadata that supplies a title, description, and image for a link shared in services that read those fields.

**Sitemap.** A file listing the public pages a site wants search engines to discover. KiCraft lists the homepage and library at `/sitemap.xml`.

**Noindex.** A page directive asking search engines to keep the page out of search results. KiCraft applies it to the Ask workspace and individual chunk pages.

**LaTeX.** A notation for equations that uses commands and braces to express formatting, such as `V_{OUT}` for an output-voltage symbol with a subscript. The KiCraft evidence reader formats common inline expressions and preserves the source text of unsupported expressions.
