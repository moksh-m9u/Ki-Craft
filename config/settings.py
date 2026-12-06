"""Every tunable and environment variable, in one place.

Values come from the environment. ``load_dotenv`` runs once at import and fills
in what ``.env`` sets and the environment does not, so a real environment
variable always wins over ``.env``. Each section below names the pipeline stage
it controls.
"""

from __future__ import annotations

import os

from dotenv import load_dotenv

load_dotenv()


def _https_url(value: str) -> str:
    """An origin as tokens write it: https:// added when missing, no trailing slash; empty stays empty.

    Clerk's dashboard shows its Frontend API URL both with and without the
    scheme, and a session token's ``iss`` always carries it.
    """
    value = value.strip().rstrip("/")
    return value if not value or value.startswith(("https://", "http://")) else f"https://{value}"


# API credentials
GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
# A Hugging Face token of the account that owns the embedding Space (private,
# so any other account's token gets 404). A read token is enough.
HF_TOKEN: str = os.getenv("HF_TOKEN", "")

# Model selection
# Embeddings for chunk summaries and questions come from the Space below, which
# runs ibm-granite/granite-embedding-278m-multilingual (src/models/embed.py):
# 768 numbers per text, inputs cut at 512 tokens. Changing the model means
# re-embedding every chunk.
EMBEDDING_SPACE_URL: str = os.getenv("EMBEDDING_SPACE_URL", "https://mokshmannu-granite-embed.hf.space")
# Texts per call during ingestion; a question is always one text.
EMBEDDING_BATCH_SIZE: int = int(os.getenv("EMBEDDING_BATCH_SIZE", "32"))
# Seconds one call may take. A Space asleep after 48 idle hours needs a minute
# or two to start, and the first question after that waits for it.
EMBEDDING_TIMEOUT_SECONDS: float = float(os.getenv("EMBEDDING_TIMEOUT_SECONDS", "180"))
# The model's output size: chunks.embedding is a vector of this many numbers
# (src/db/schema.py). A model of another size needs a migration for that
# column as well as re-embedding every chunk.
EMBEDDING_DIMENSIONS: int = 768
# Default provider and model for answers. Both must be listed in
# config/providers.py; the API key is GEMINI_API_KEY.
GENERATION_PROVIDER: str = "gemini"
GENERATION_MODEL: str = "gemini-3.5-flash-lite"

# Storage locations
IMAGES_DIR: str = "dbv2/images"
# One chunk export per ingested document, <source>.json.
EXPORTS_DIR: str = "exports"

# Postgres (Neon). Both point at the same database. The API uses the pooled
# string (host ends in -pooler), which shares a few server connections among
# many clients. Migrations and bulk copies use the direct one, because they
# hold one long session that a transaction pooler would split. Empty until set.
DATABASE_URL: str = os.getenv("DATABASE_URL", "")
DATABASE_URL_DIRECT: str = os.getenv("DATABASE_URL_DIRECT", "")
# The production branch's direct string, read only by scripts/copy_document.py,
# which copies documents from DATABASE_URL_DIRECT (dev) into it. Nothing else
# writes to production, so .env can keep pointing at dev.
PRODUCTION_DATABASE_URL_DIRECT: str = os.getenv("PRODUCTION_DATABASE_URL_DIRECT", "")

# Object storage for the original PDFs, any S3-compatible service (Backblaze B2
# today). Each document's PDF is pdfs/<source>.pdf in the bucket; the API hands
# out short-lived signed links to it (src/pdfs.py) and never carries the bytes.
# The endpoint may be given without its scheme; https is the only one allowed.
STORAGE_ENDPOINT: str = os.getenv("STORAGE_ENDPOINT", "").strip().removeprefix("https://")
STORAGE_ENDPOINT = f"https://{STORAGE_ENDPOINT}" if STORAGE_ENDPOINT else ""
STORAGE_ACCESS_KEY_ID: str = os.getenv("STORAGE_ACCESS_KEY_ID", "")
STORAGE_SECRET_ACCESS_KEY: str = os.getenv("STORAGE_SECRET_ACCESS_KEY", "")
STORAGE_BUCKET: str = os.getenv("STORAGE_BUCKET", "")
# How long a signed PDF link works. Long enough to open and scroll a PDF; a
# viewer that comes back later asks the API for a fresh one.
PDF_LINK_SECONDS: int = 900

# Retrieval settings
# Chunks are found by hybrid search (src/retrieval/search.py): embedding
# search and BM25 keyword search, their rankings merged with Reciprocal Rank
# Fusion. It replaced MMR on 2026-12-03, when the evaluation found it gives
# the model the answer's chunk for 85% of golden-set questions against 63%
# (docs/TRADEOFFS.md, section 14); MMR now lives only in evals/.
# Each value below can be overridden by an environment variable of the same
# name, so an evaluation run can compare them without editing code.
# Number of chunks to return. Every returned chunk's text and tables go into
# the prompt, so this is also the model's context size. A request's top_k
# overrides it.
RETRIEVAL_K: int = int(os.getenv("RETRIEVAL_K", "5"))
# How many results of each ranking the merge looks at, and RRF's constant k
# (each chunk scores 1 / (k + rank) per ranking; 60 is the value from the
# original RRF paper and the one the evaluation measured).
RETRIEVAL_MERGE_DEPTH: int = int(os.getenv("RETRIEVAL_MERGE_DEPTH", "50"))
RETRIEVAL_RRF_K: int = int(os.getenv("RETRIEVAL_RRF_K", "60"))

# Generation settings
# Sent only to models whose catalogue entry accepts a temperature. The
# default model (gemini-3.5-flash-lite) uses fixed sampling, so this value
# does not reach it.
GENERATION_TEMPERATURE: float = 0.0

# Most figures sent to the model per question, taken in chunk order (all of
# chunk 1's, then chunk 2's, ...). Each image costs far more input tokens
# than a chunk's text, so this is the main cost lever. 0 sends every image.
# A request's max_images overrides it.
GENERATION_MAX_IMAGES: int = int(os.getenv("GENERATION_MAX_IMAGES", "3"))

# Output token limit per answer, to cap cost and runaway replies. Raise it if
# answers stop mid-sentence.
GENERATION_MAX_TOKENS: int = int(os.getenv("GENERATION_MAX_TOKENS", "512"))

# Sign-in and request limits (api/auth.py, api/limits.py, src/db/quota.py)
# The Clerk instance's Frontend API URL, e.g. https://example.clerk.accounts.dev.
# Set, the two query routes need a valid Clerk session token whose issuer is
# this URL, and its public keys are read from <URL>/.well-known/jwks.json.
# Empty, sign-in is off: for local development and tests only.
CLERK_ISSUER: str = _https_url(os.getenv("CLERK_ISSUER", ""))
# The site origins a token may be issued for (its azp claim), comma-separated,
# e.g. https://kicraft.vercel.app,http://localhost:3000. A token minted for
# another site is refused.
CLERK_AUTHORIZED_PARTIES: frozenset[str] = frozenset(
    origin.strip().rstrip("/") for origin in os.getenv("CLERK_AUTHORIZED_PARTIES", "").split(",") if origin.strip()
)
# Model tokens (input plus output) each signed-in user may spend per UTC day
# with the server's model key. A median answer uses about 7,200 and the
# longest measured 16,400, so 50,000 is about seven answers. Questions asked
# with the user's own key (the llm object) are not counted.
QUERY_DAILY_TOKENS: int = int(os.getenv("QUERY_DAILY_TOKENS", "50000"))
# Tokens set aside when a question starts, before its real usage is known,
# and replaced by the real count when the answer ends. It is what an answer
# costs when the visitor leaves before the end, so it sits near the median.
QUERY_TOKEN_RESERVE: int = int(os.getenv("QUERY_TOKEN_RESERVE", "8000"))
# Clerk user ids (user_...) with no limits at all, comma-separated: the owner.
QUERY_UNLIMITED_USERS: frozenset[str] = frozenset(
    user.strip() for user in os.getenv("QUERY_UNLIMITED_USERS", "").split(",") if user.strip()
)
# Burst limits, as token buckets: a bucket holds BURST requests and gets one
# back every REFILL_SECONDS. Questions are counted per signed-in user, and
# retrieval (which calls the embedding Space for every question) per visitor IP address.
QUERY_BURST: int = int(os.getenv("QUERY_BURST", "3"))
QUERY_REFILL_SECONDS: float = float(os.getenv("QUERY_REFILL_SECONDS", "20"))
RETRIEVE_BURST: int = int(os.getenv("RETRIEVE_BURST", "10"))
RETRIEVE_REFILL_SECONDS: float = float(os.getenv("RETRIEVE_REFILL_SECONDS", "1"))
# Largest request the server's own model key answers. Each chunk and figure
# adds prompt tokens (a figure costs far more than a chunk's text), and the
# daily budget only learns an answer's cost at its end, so a question with
# 30 chunks and every figure could spend several days of budget at once.
# Questions with the user's own key may ask for more (up to the request
# limits in api/schemas.py). max_images=0, which means every figure, is
# refused on the server key.
# The longest question anyone may send (api/schemas.py); guests get less.
QUESTION_MAX_CHARS: int = 2000
SERVER_KEY_MAX_TOP_K: int = int(os.getenv("SERVER_KEY_MAX_TOP_K", "10"))
SERVER_KEY_MAX_IMAGES: int = int(os.getenv("SERVER_KEY_MAX_IMAGES", "5"))
# Guests (no account) may try a few questions before signing in. They are
# counted per browser (a random id the site keeps in a cookie), over all
# days, and per visitor IP address per UTC day, so clearing cookies only goes
# so far; past either limit, the site asks them to sign in. Guest questions
# are smaller than a signed-in user's: a shorter question, fewer chunks and
# figures, and never the guest's own model key.
GUEST_QUESTIONS_PER_BROWSER: int = int(os.getenv("GUEST_QUESTIONS_PER_BROWSER", "2"))
GUEST_QUESTIONS_PER_IP: int = int(os.getenv("GUEST_QUESTIONS_PER_IP", "10"))
GUEST_MAX_QUESTION_CHARS: int = int(os.getenv("GUEST_MAX_QUESTION_CHARS", "500"))
GUEST_MAX_TOP_K: int = int(os.getenv("GUEST_MAX_TOP_K", "5"))
GUEST_MAX_IMAGES: int = int(os.getenv("GUEST_MAX_IMAGES", "3"))
# Shared with the site's /api/rag proxy. Every request reaches this API from
# Vercel's servers, so the proxy names the visitor (X-Visitor-IP) and the
# guest's browser (X-Guest-Id) with this secret in X-Proxy-Secret; the API
# believes those headers only when the secret matches. Empty, they are
# ignored and guests cannot ask.
RAG_PROXY_SECRET: str = os.getenv("RAG_PROXY_SECRET", "")

# Saved chats (src/db/chats.py, api/routers/chats.py). Each member and each
# guest's browser may keep CHAT_MAX_PER_OWNER chats; a new one beyond that is
# refused until one is deleted. A chat holds at most CHAT_MAX_TURNS questions.
# One saved question keeps its retrieved chunks and answer as the API sent
# them: about 10 to 60 KB, and 30 of the largest chunks come to about 350 KB,
# so CHAT_TURN_MAX_BYTES leaves room for that and refuses anything bigger.
# Saves have a burst limit like retrieval, per member or, for guests, per
# visitor IP address (a guest can clear the cookie that names the browser).
CHAT_MAX_PER_OWNER: int = int(os.getenv("CHAT_MAX_PER_OWNER", "100"))
CHAT_MAX_TURNS: int = int(os.getenv("CHAT_MAX_TURNS", "100"))
CHAT_TURN_MAX_BYTES: int = int(os.getenv("CHAT_TURN_MAX_BYTES", str(512 * 1024)))
CHAT_SAVE_BURST: int = int(os.getenv("CHAT_SAVE_BURST", "20"))
CHAT_SAVE_REFILL_SECONDS: float = float(os.getenv("CHAT_SAVE_REFILL_SECONDS", "3"))

# PDF extraction settings (unstructured partition_pdf)
PDF_STRATEGY: str = "hi_res"
PDF_EXTRACT_IMAGE_BLOCK_TYPES: list[str] = ["Image"]
PDF_INFER_TABLE_STRUCTURE: bool = True
# An image whose OCR words repeat on this many pages is a logo, not a figure.
PDF_DECORATION_MIN_PAGES: int = 3
# A short image whose OCR text contains one of these words is a vendor logo,
# even on fewer pages (OCR sometimes reads only part of it, as "instruments").
# Whole words, lowercase; comma-separated in the environment.
PDF_LOGO_WORDS: tuple[str, ...] = tuple(
    word.strip().lower()
    for word in os.getenv(
        "PDF_LOGO_WORDS",
        "texas,instruments,microchip,onsemi,nxp,infineon,renesas,stmicroelectronics",
    ).split(",")
    if word.strip()
)

# Chunking settings (unstructured chunk_by_title)
CHUNK_MAX_CHARACTERS: int = 3000
CHUNK_NEW_AFTER_N_CHARS: int = 2400
CHUNK_COMBINE_UNDER_N_CHARS: int = 500
CHUNK_ISOLATE_TABLES: bool = False

# Summary settings (the chunk summaries written at ingestion)
# The vision model that writes the chunk summaries during ingestion, served on
# this machine by `python -m mlx_vlm.server`, which speaks the OpenAI chat
# protocol. (A Hugging Face router backend was removed on 2026-12-04, once its
# free credit was gone; docs/TRADEOFFS.md, section 3.)
SUMMARY_BASE_URL: str = os.getenv("SUMMARY_BASE_URL", "http://127.0.0.1:8080/v1")
SUMMARY_MODEL: str = os.getenv("SUMMARY_MODEL", "mlx-community/Qwen3.5-4B-MLX-4bit")
# mlx_vlm.server checks a key only when MLX_VLM_SERVER_API_KEY is set for it;
# the OpenAI client still needs a non-empty value.
SUMMARY_API_KEY: str = os.getenv("MLX_VLM_SERVER_API_KEY", "local")
SUMMARY_TEMPERATURE: float = float(os.getenv("SUMMARY_TEMPERATURE", "0.0"))
# The embedding model reads only the first 512 tokens of a
# summary, so a longer one costs generation time and is never searched.
SUMMARY_MAX_TOKENS: int = int(os.getenv("SUMMARY_MAX_TOKENS", "512"))
# Seconds one summary call may take before it is retried. A 4B model on a
# laptop can need a minute or more for a chunk with several figures.
SUMMARY_TIMEOUT_SECONDS: float = float(os.getenv("SUMMARY_TIMEOUT_SECONDS", "300"))
# Retries after a timeout, connection error, 429 or 5xx, with exponential
# backoff (done by the OpenAI client). After the last one the document fails.
SUMMARY_MAX_RETRIES: int = int(os.getenv("SUMMARY_MAX_RETRIES", "2"))
# Most figures sent with one chunk's summary call (0 = all). Each figure costs
# prompt tokens and, on a local model, memory.
SUMMARY_MAX_IMAGES: int = int(os.getenv("SUMMARY_MAX_IMAGES", "0"))
# Sent as extra request fields that mlx_vlm.server reads.
# Largest image area in pixels; bigger figures are downscaled before encoding.
# 1280 * 28 * 28 is the cap Qwen-VL models are commonly run with.
SUMMARY_MAX_PIXELS: int = int(os.getenv("SUMMARY_MAX_PIXELS", str(1280 * 28 * 28)))
# Above 1.0 discourages the repeated lines small models fall into.
SUMMARY_REPETITION_PENALTY: float = float(os.getenv("SUMMARY_REPETITION_PENALTY", "1.1"))
# Off: the summary is the whole answer, and reasoning would spend max_tokens.
SUMMARY_THINKING: bool = os.getenv("SUMMARY_THINKING", "false").lower() == "true"
