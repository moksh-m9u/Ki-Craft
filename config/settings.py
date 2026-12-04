"""Every tunable and environment variable, in one place.

Values come from the environment. ``load_dotenv`` runs once at import and fills
in what ``.env`` sets and the environment does not, so a real environment
variable always wins over ``.env``. Each section below names the pipeline stage
it controls.
"""

from __future__ import annotations

import os
from typing import Literal, get_args

from dotenv import load_dotenv

load_dotenv()


def _env_choice(name: str, default: str, allowed: tuple[str, ...]) -> str:
    """Read ``name`` from the environment and check it is one of ``allowed``.

    Raises:
        ValueError: If the variable is set to a value not in ``allowed``, so a
            typo stops the process at startup instead of failing per query.
    """
    value = os.getenv(name, default)
    if value not in allowed:
        raise ValueError(f"{name}={value!r} is not one of: {', '.join(allowed)}")
    return value


def _https_url(value: str) -> str:
    """An origin as tokens write it: https:// added when missing, no trailing slash; empty stays empty.

    Clerk's dashboard shows its Frontend API URL both with and without the
    scheme, and a session token's ``iss`` always carries it.
    """
    value = value.strip().rstrip("/")
    return value if not value or value.startswith(("https://", "http://")) else f"https://{value}"


# API credentials
GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
HF_TOKEN: str = os.getenv("HF_TOKEN", "")
WATSONX_API_KEY: str = os.getenv("WATSONX_API_KEY", "")
WATSONX_PROJECT_ID: str = os.getenv("WATSONX_PROJECT_ID", "")
# Regional watsonx.ai endpoint; must be the region the project lives in.
WATSONX_URL: str = os.getenv("WATSONX_URL", "https://eu-de.ml.cloud.ibm.com")

# Model selection
# Embedding model (served by watsonx.ai) for chunk summaries and questions.
# Changing it means re-embedding every chunk.
EMBEDDING_MODEL: str = "ibm/granite-embedding-278m-multilingual"
# The model's context limit; longer inputs are truncated by watsonx.
EMBEDDING_MAX_INPUT_TOKENS: int = 512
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
# How chunks are picked for a question:
#   hybrid                      embedding search and BM25 keyword search, their
#                               rankings merged with Reciprocal Rank Fusion; the
#                               default since 2026-12-03, when the evaluation
#                               found it gives the model the answer's chunk for
#                               85% of golden-set questions against 63% for mmr
#                               (docs/TRADEOFFS.md, section 14)
# and the three search types LangChain's ``as_retriever`` accepts:
#   similarity                  the k nearest chunks by cosine similarity
#   mmr                         fetch RETRIEVAL_FETCH_K nearest, keep k that are
#                               relevant and different from each other
#   similarity_score_threshold  the nearest chunks scoring at least
#                               RETRIEVAL_SCORE_THRESHOLD, at most k; can
#                               return none
# Every value below can be overridden by an environment variable of the same
# name, so an evaluation run can compare them without editing code.
RetrievalSearchType = Literal["hybrid", "similarity", "mmr", "similarity_score_threshold"]
RETRIEVAL_SEARCH_TYPES: tuple[str, ...] = get_args(RetrievalSearchType)
RETRIEVAL_SEARCH_TYPE: RetrievalSearchType = _env_choice(  # type: ignore[assignment]
    "RETRIEVAL_SEARCH_TYPE", "hybrid", RETRIEVAL_SEARCH_TYPES
)
# Number of chunks to return. Every returned chunk's text and tables go into
# the prompt, so this is also the model's context size. A request's top_k
# overrides it.
RETRIEVAL_K: int = int(os.getenv("RETRIEVAL_K", "5"))
# hybrid only: how many results of each ranking the merge looks at, and RRF's
# constant k (each chunk scores 1 / (k + rank) per ranking; 60 is the value
# from the original RRF paper and the one the evaluation measured).
RETRIEVAL_MERGE_DEPTH: int = int(os.getenv("RETRIEVAL_MERGE_DEPTH", "50"))
RETRIEVAL_RRF_K: int = int(os.getenv("RETRIEVAL_RRF_K", "60"))
# mmr only: candidate pool the k chunks are chosen from.
RETRIEVAL_FETCH_K: int = int(os.getenv("RETRIEVAL_FETCH_K", "20"))
# mmr only: 1 ranks purely by relevance, 0 purely by diversity. 0.5 is
# LangChain's default, so setting it here changes nothing until overridden.
RETRIEVAL_LAMBDA_MULT: float = float(os.getenv("RETRIEVAL_LAMBDA_MULT", "0.5"))
# similarity_score_threshold only: minimum relevance score (0 to 1; with
# cosine distance the score is 1 - distance).
RETRIEVAL_SCORE_THRESHOLD: float = float(os.getenv("RETRIEVAL_SCORE_THRESHOLD", "0.5"))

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
# retrieval (which calls watsonx for every question) per visitor IP address.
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

# Enhancement (AI summary) settings
# Which vision model writes the chunk summaries during ingestion. Both speak
# the OpenAI chat protocol:
#   huggingface: GLM-4.5V through the Hugging Face router (needs HF_TOKEN and credit);
#   local: a model served on this machine by `python -m mlx_vlm.server`.
ENHANCEMENT_BACKEND: str = _env_choice("ENHANCEMENT_BACKEND", "huggingface", ("huggingface", "local"))
ENHANCEMENT_BACKENDS: dict[str, dict[str, str]] = {
    "huggingface": {
        "base_url": "https://router.huggingface.co/v1",
        "model": "zai-org/GLM-4.5V",
    },
    "local": {
        "base_url": os.getenv("LOCAL_ENHANCEMENT_BASE_URL", "http://127.0.0.1:8080/v1"),
        "model": os.getenv("LOCAL_ENHANCEMENT_MODEL", "mlx-community/Qwen3.5-4B-MLX-4bit"),
    },
}
ENHANCEMENT_TEMPERATURE: float = float(os.getenv("ENHANCEMENT_TEMPERATURE", "0.0"))
# The embedder reads only the first EMBEDDING_MAX_INPUT_TOKENS (512) of a
# summary, so a longer one costs generation time and is never searched.
ENHANCEMENT_MAX_TOKENS: int = int(os.getenv("ENHANCEMENT_MAX_TOKENS", "512"))
# Seconds one summary call may take before it is retried. A 4B model on a
# laptop can need a minute or more for a chunk with several figures.
ENHANCEMENT_TIMEOUT_SECONDS: float = float(os.getenv("ENHANCEMENT_TIMEOUT_SECONDS", "300"))
# Retries after a timeout, connection error, 429 or 5xx, with exponential
# backoff (done by the OpenAI client). After the last one the document fails.
ENHANCEMENT_MAX_RETRIES: int = int(os.getenv("ENHANCEMENT_MAX_RETRIES", "2"))
# Most figures sent with one chunk's summary call (0 = all). Each figure costs
# prompt tokens and, on a local model, memory.
ENHANCEMENT_MAX_IMAGES: int = int(os.getenv("ENHANCEMENT_MAX_IMAGES", "0"))
# Local backend only; sent as extra request fields that mlx_vlm.server reads.
# Largest image area in pixels; bigger figures are downscaled before encoding.
# 1280 * 28 * 28 is the cap Qwen-VL models are commonly run with.
LOCAL_ENHANCEMENT_MAX_PIXELS: int = int(os.getenv("LOCAL_ENHANCEMENT_MAX_PIXELS", str(1280 * 28 * 28)))
# Above 1.0 discourages the repeated lines small models fall into.
LOCAL_ENHANCEMENT_REPETITION_PENALTY: float = float(os.getenv("LOCAL_ENHANCEMENT_REPETITION_PENALTY", "1.1"))
# Off: the summary is the whole answer, and reasoning would spend max_tokens.
LOCAL_ENHANCEMENT_THINKING: bool = os.getenv("LOCAL_ENHANCEMENT_THINKING", "false").lower() == "true"
