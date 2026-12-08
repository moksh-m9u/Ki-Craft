# Engineering trade-offs

This document records, for each component of the system, what we use today, what else we could use, and why. Every choice here should be one we can defend. Each section ends with a short "how to defend it" answer and the current status.

Scope is the current phase: a user uploads a datasheet-style PDF and asks questions about it. The future PCB design agent is deliberately left out.

**How to read the option tables.** Every alternative stays in the table, because the comparison is what makes a choice defensible. A marker in brackets after the option name records the owner's position:

- **(chosen)**: the owner's current choice. Work proceeds with it.
- **(future option)**: kept deliberately for later; not being built now.
- **(to research)**: an open to-do that needs research before a decision.
- **(not pursued)**: considered and set aside, with the reason in the section.

A chosen option is not frozen. When an agent works on that area it should still give its own opinion and ask the owner if it sees a better path, then carry on with the chosen option unless the owner changes it. Owner decisions recorded on 2026-11-13 are marked "Owner (2026-11-13)".

## The system in one paragraph

Ingestion is offline. A PDF is partitioned into elements (text, tables, images) by `unstructured`. The elements are grouped into chunks by section title, and a vision LLM writes one searchable summary per chunk. Only the summary is embedded (IBM Granite 278M on our Hugging Face Space, 768 dimensions) and stored in Postgres with pgvector (Chroma until 2026-11-23). The original text, the tables (as HTML) and the figure paths are stored in the same rows; the figure files stay on disk.

At query time the question is embedded, and hybrid search returns 5 chunks: Postgres ranks every chunk by embedding similarity (pgvector) and by BM25 keyword score, and the two rankings are merged with Reciprocal Rank Fusion. Until 2026-12-03 it was MMR over the 20 nearest by cosine distance. The original text, tables, and images are read back with them and sent to Gemini as a multimodal prompt. FastAPI serves this as `/v1/retrieve`, `/v1/query` (an optional `llm` object picks the model), and `/v1/query/stream` (SSE), and the Next.js site in `frontend/` is the UI.

The central design idea is **index the summary, answer from the original**. Summaries are good for matching questions. Originals are good for exact numbers.

## 1. PDF extraction

**Today:** `unstructured.partition_pdf` with `strategy="hi_res"`, `infer_table_structure=True`, and image blocks extracted as base64 (`src/ingestion/extract.py`).

| Option | Strengths | Weaknesses |
|---|---|---|
| unstructured hi_res (current, chosen) | Layout model finds tables and figures; HTML tables; one library | Slow, heavy system dependencies (poppler, tesseract), a CPU-bound model on every page, table quality varies |
| PyMuPDF / pdfplumber | Very fast, exact text from digital PDFs, coordinates for every span | No layout understanding; tables and figures need custom logic |
| Docling (IBM) | Good table structure, reading order, page and bounding box provenance, runs locally | Another heavy model stack; newer |
| Unstructured's hosted Parse API (future option, the one planned for production) | Best table quality with no ops; same vendor and element model as the local parser, so one adapter covers both; `UNSTRUCTURED_API_KEY` and `UNSTRUCTURED_URL` are already in `.env`, and the comparison below was measured with them | Cost per page, data leaves the machine (datasheets under NDA), returns image boxes but no image bytes, vendor lock-in |
| Other hosted parsers (LlamaParse, Azure Document Intelligence, Reducto) | Strong table quality with no ops | Cost per page, data leaves the machine, a second vendor and element format to adapt, no key or account set up |
| Vision retrieval (ColPali, ColQwen) | Skips OCR; retrieves whole page images; strong on figure-heavy pages | About 1,000 vectors per page, needs a GPU-class model, gives no text to quote or compute with |

Datasheets are mostly digital (not scanned) PDFs, so text extraction is easy and tables are the hard part. The biggest gap in the current choice is not the parser, it is **provenance**: we do not keep the page number and bounding box of each chunk, so answers cannot cite "page 12, Table 6". Docling or PyMuPDF both give coordinates.

**How to defend it:** "I needed text, tables, and figures from one tool without building a layout pipeline myself, so I used unstructured hi_res. Its cost is speed, which does not matter for offline ingestion. The thing I would change first is keeping page numbers and coordinates, because citations are what make a datasheet assistant trustworthy."

**Owner (2026-11-13):** local unstructured hi_res in development, Unstructured's hosted Parse API in production. The reason is deployment: hi_res needs poppler, tesseract, and a layout model on every page, and the free tiers of Render or Railway cannot run that within their memory and CPU limits. One environment variable, read in `config/settings.py`, picks the backend (planned name `PARSER_BACKEND=local|hosted`), so switching is an edit to the deployment's environment, not to code. For now the parser is the only setting that differs between development and production.

### Local hi_res compared with the hosted Parse API

Measured on 2026-11-13 with `data/AN699.pdf` (13 pages), local settings as in `config/settings.py`, hosted call `POST {UNSTRUCTURED_URL}/parse` with `output=elements`, `include=coordinates`, `include=table_html`, and the default `profile=balanced`.

| | Local hi_res | Hosted Parse (balanced) |
|---|---|---|
| Time | 162 s on the M4 (first run includes model loading) | 46 s |
| Elements | 276 | 223 |
| Tables with HTML | 4; three of them almost empty (1 of 30 cells filled) although the text was read | 5; 24 to 30 of 30 cells filled |
| Images detected | 21, saved as JPEG files | 48, as elements with coordinates only |
| Page number and coordinates | on every element | on every element (`PixelSpace`, page rendered at 2125 x 2750) |
| Image bytes | yes (files on disk) | **no**: the v2 API has no `image_base64` field and no image extraction setting |

What this means:

- Hosted table quality is clearly better on this document, which matters most for datasheets. One document is not proof; Checkpoint 5's evaluation set should confirm it.
- Element types differ (hosted has `Footer`, `PageNumber`, `Form`; local has `Header`, `Formula`, `UncategorizedText`), and the hosted metadata has fewer keys. Code that reads elements must depend only on the shared fields: `type`, `text`, `metadata.page_number`, `metadata.coordinates`, `metadata.text_as_html`. A small adapter can turn both outputs into one internal shape, so chunking does not care which backend ran.
- The hosted API does not return figure images. Because every image element has a page number and a bounding box, the figure can be cropped from a render of that page (for example with `pypdfium2`, already installed with unstructured). That keeps one way of producing figure files for both backends, and the same boxes later drive highlighted citations.
- `chunk_by_title` runs on our side on the elements, so chunking stays identical.
- The `/extract` endpoint is a different tool: it fills a JSON Schema you supply (for example part number, package, absolute maximum ratings). It does not replace Parse. It is a candidate for the key-specs card (`docs/PRODUCT_RESEARCH.md`, item 5), and can reuse a finished Parse by its id.
- The hosted API sends the document to Unstructured. That is acceptable for public datasheets and is the reason a local mode stays available for confidential ones.
- The `best` profile was not tested.

**Status:** keep hi_res locally. Add the backend switch, the element adapter, and figure cropping in Checkpoint 7, together with page provenance.

## 2. Chunking

**Today:** `chunk_by_title` with max 3,000 characters, a new chunk after 2,400, and chunks under 500 combined (`src/ingestion/chunking.py`, `config/settings.py`).

| Option | Strengths | Weaknesses |
|---|---|---|
| By title (current, chosen) | Follows the document's own sections ("Electrical Characteristics", "Layout Guidelines"); tables stay with their heading | Long sections get cut at arbitrary points; very uneven chunk sizes |
| Fixed size with overlap | Simple, predictable token counts | Splits tables and spec rows mid-way, which is fatal for datasheets |
| Page-level | Matches how engineers cite datasheets; pairs naturally with page images | A page mixes unrelated topics; weaker matching |
| Element-level plus parent retrieval | Small units for matching, the whole section for the answer | More moving parts to explain |

There is an interaction with embeddings: the embedding model accepts only 512 tokens, roughly 2,000 characters. 45 of the 270 summaries (about 17 percent) are longer than 2,000 characters and are silently truncated. An earlier count of 39 of 312 included the TLV1117 chunks twice and left out LM555. Either chunks and summaries must be shorter, or the embedding model needs a longer context.

**How to defend it:** "Datasheets are organised by section, and a question usually targets one section, so title-based chunking matches the structure. Fixed-size chunking would split electrical characteristics tables. I measured that about 17 percent of summaries exceed the embedding limit, so the next step is capping summary length."

**Owner (2026-11-13):** chunk by title only, for now.

**Status:** keep. Cap summary length for new uploads and measure the effect with the evaluation set (Checkpoint 5).

### The chunk type: our `Chunk`, not LangChain's `Document`

**Today:** one dataclass, `src/chunk.py:Chunk` (`record_id`, `source`, `chunk_id`, `summary`, `raw_text`, `tables_html`, `image_paths`), is the only chunk shape in the code. Ingestion builds it (without a record id), the exports in `exports/` hold it, storing gives it its id, and retrieval, the prompt, the citation check and the API pass it. The query path switched to it during Checkpoint 6; ingestion followed on 2026-12-01, when the exports also stopped carrying figures as base64.

Before that, ingestion built LangChain `Document` objects: the summary in `page_content`, and the original text, tables and base64 figures as a JSON string inside `metadata["original_content"]`. The exports were never LangChain's format either. A serialised `Document` is `{page_content, metadata, id, type}`, while our files were `{chunk_id, enhanced_content, metadata.original_content{...}}`, so no LangChain loader could read them as they were. Moving to `Chunk` changed one custom format for a clearer one; it gave up no plug-and-play that existed.

| Option | Strengths | Weaknesses |
|---|---|---|
| Our own `Chunk` dataclass (chosen) | Every field is named and typed, so a misspelt field fails at once instead of reading an empty metadata key; one shape from ingestion to the API; `read_export` checks each export entry against its fields; easy to explain from one file | A LangChain component that expects `Document`s needs a small adapter |
| LangChain `Document` everywhere (not pursued) | Plugs straight into LangChain vector stores, text splitters, retrievers, rerankers and evaluation helpers | Everything except the text is an untyped `metadata` dict; the code never showed what a chunk holds, and the old exports nested a JSON string inside it |
| Both, converted at every step (not pursued) | Each side keeps its own type | Two shapes to keep in step; this was the old state of ingestion |

**What the adapter is.** LangChain has no converter for our type, but the mapping is one line:

```python
Document(page_content=chunk.summary, metadata={"record_id": chunk.record_id, "source": chunk.source, "chunk_id": chunk.chunk_id})
```

It is needed only where we hand chunks to a LangChain component that expects Documents:
- LangChain vector stores (`PGVector.add_documents`, Chroma);
- text splitters;
- anything built on `BaseRetriever`: `ContextualCompressionRetriever`, LangChain's rerankers, and `EnsembleRetriever` for hybrid search;
- some evaluation helpers.

None of these is used today. `PostgresRetriever` is our own and returns `Chunk` objects, and storage goes through SQLAlchemy. The one place that already shows chunks in the `Document` layout is the LangSmith trace: `src/retrieval/search.py:_trace_documents` writes `page_content` and `metadata` dicts so the LangSmith UI displays them as documents.

**How to defend it:** "Our chunks carry more than text: original text, tables, figure paths and a stable record id, which figure URLs depend on. A typed dataclass makes that visible and checked, where a `Document` hides it in a dictionary. LangChain stays at the edges: the chat model clients, the embedding client, and the trace. If a LangChain component ever needs Documents, a one-line adapter converts at that edge, and the core types stay ours."

**Status:** keep. Add a `chunk_to_document` helper only when a real caller needs it, most likely hybrid search or re-ranking after the Checkpoint 5 baseline, and only if a LangChain implementation is chosen for it.

## 3. Enrichment (chunk summaries)

**Today:** for every chunk with tables or figures, a vision model receives the text, the tables, and the images and writes a summary (`src/ingestion/summarise.py`). The summary becomes the embedded `page_content`. The model is Qwen3.5-4B, 4-bit, served on the owner's Mac by `mlx_vlm.server` (added 2026-11-16). A second backend, GLM-4.5V on the Hugging Face router, was removed on 2026-12-04 once its free credit was gone.

Why summarise at all: a raw chunk might be a table of numbers that embeds poorly against a question like "what is the dropout voltage at 1 A". A summary written in words ("dropout voltage versus load current, 1.2 V typical at 800 mA") matches questions far better, and it describes figures that would otherwise be invisible to a text embedder.

| Option | Strengths | Weaknesses |
|---|---|---|
| Hosted VLM on HF router (GLM-4.5V, previous) (to research) | Strong vision, no local hardware | Free credit is gone; data leaves the machine; the provider can change or disappear |
| Gemini Flash-Lite (already used for generation) | Same key and vendor as generation; strong vision; cheap with a free tier; has an OpenAI-compatible endpoint, so `summarise.py` barely changes | Rate limits on the free tier; one vendor for two jobs |
| Local VLM on the M4 via mlx-vlm, Qwen3.5-4B 4-bit (chosen for local runs, 2026-11-16); larger Qwen-VL or Gemma models, Ollama, LM Studio (to research) | Free, private (works for NDA datasheets), reproducible, no credits to lose | Slower; a 16 GB machine limits the model to about 8B parameters at 4-bit; quality is somewhat lower on dense tables |
| No summary, embed raw text | Simplest; nothing to hallucinate | Figures are invisible; tables match badly |
| Multi-vector (embed both raw and summary) (to research) | Best recall | Twice the vectors; more to explain |

**What the model is given (2026-11-16).** Page decoration is removed before chunking: on `ne555.pdf` that was 44 running headers, 4 footers and 30 of 78 "figures", which were the TI logo (28 found by repetition, 2 more by the vendor words in `PDF_LOGO_WORDS`, where OCR had read only "instruments"). Left in, the header put the part list, document number and dates into most summaries, and the logo took figure slots both in the summary call and in the answer prompt (`max_images`). The running header is kept once as the prompt's `DOCUMENT` line, so a chunk can still name its part. The prompt asks for what is specific to the chunk, in plain text of at most about 200 words, with at most 3 questions and 3 search terms; `SUMMARY_MAX_TOKENS` is 512, because the embedder reads only the first 512 tokens.

A summary can hallucinate. That is acceptable only because the answer is generated from the original content, not the summary. The summary's job is just to be found.

`mlx_vlm.server` speaks the OpenAI chat protocol, so the OpenAI client talks to it; only the base URL, the model id and three extra request fields (`_MLX_FIELDS` in `src/ingestion/summarise.py`) are specific to it. Any other OpenAI-compatible server (Ollama serves one at `http://localhost:11434/v1`, Gemini has one too) could take its place by changing those.

The local backend is built for long unattended runs (for example a folder of PDFs overnight), so its failure modes are handled explicitly:

| Failure | Handling |
|---|---|
| Server not started | `check_summary_server` fails before any PDF is parsed and prints the start command |
| Slow or hung call | `SUMMARY_TIMEOUT_SECONDS` (300), then retried |
| Timeout, connection error, 429, 5xx | the OpenAI client retries `SUMMARY_MAX_RETRIES` times (2) with exponential backoff |
| Still failing, or no text returned | `SummaryError`; that PDF writes nothing and the batch moves on. Re-running the same command skips PDFs whose export exists, so it resumes |
| Summary cut off at `SUMMARY_MAX_TOKENS` | kept, with a warning; a partial summary still helps retrieval |
| Small model repeating itself | `SUMMARY_REPETITION_PENALTY` (1.1) |
| Large figures using too much memory | `SUMMARY_MAX_PIXELS` (1280 x 28 x 28); `SUMMARY_MAX_IMAGES` caps figures per call |
| Reasoning spending the token budget | `SUMMARY_THINKING` off |

Before 2026-11-16 a failed call silently stored the chunk's first 300 characters as its summary. That hid a dead provider: a whole document could be indexed with placeholder summaries and nothing would say so. Failing loudly is safer for a batch job.

The summarizer is needed only for **new** documents. The existing summaries are stored in Postgres and in `exports/`, and they move to Postgres as they are (section 5).

**How to defend it:** "Summaries are an index, not a source. They translate tables and figures into the language people ask in, which raises recall, and the generator still reads the original so a bad summary costs recall, never correctness. Summaries are produced once and stored, so losing a provider never forces re-summarizing the corpus."

**Owner (2026-11-13):** keep the existing summaries exactly as they are (270, after the duplicate TLV1117 copy was removed on 2026-11-14; recorded as 312 at the time). For new uploads, three options go on the to-do list, each needing research before a decision:

1. **A hosted multimodal model** that accepts at least 5 to 6 images per request, so one chunk's figures fit in a single call. GLM-4.5V is the reference point; any comparable model through an OpenAI-compatible endpoint qualifies.
2. **A local vision language model.** Deep research is needed on both the serving framework (Ollama, LM Studio, mlx-vlm, llama.cpp) and the model (for example the Qwen-VL and Gemma families), judged on table reading, images per call, speed on the owner's 16 GB M4, and memory.
3. **Multi-vector embeddings**, embedding more than one representation per chunk (raw text and summary, or several vectors per chunk).

**Status:** option 2 works for local and batch ingestion (2026-11-16): Qwen3.5-4B on mlx-vlm. How its summaries compare with GLM-4.5V's on retrieval is still to measure with the evaluation set (Checkpoint 5). The summarizer for uploads in production stays open for Checkpoint 7.

## 4. Embeddings

**Today:** `ibm-granite/granite-embedding-278m-multilingual`, 768 dimensions, 512-token input with truncation, served by our own private Hugging Face Space on free ZeroGPU hardware (`src/models/embed.py`, `EMBEDDING_SPACE_URL`). It replaced a local 384-dimension Hugging Face model; until 2026-12-06 the same model ran on watsonx.ai (eu-de).

| Option | Strengths | Weaknesses |
|---|---|---|
| Granite 278M on our Hugging Face Space (current, chosen) | Same model and vectors as watsonx; free, no card; no model in the API image | Sleeps after 48 idle hours (the next question waits a minute or two); a daily free GPU allowance; Hugging Face can change the free tier |
| watsonx Granite 278M (until 2026-12-06) | Managed API; no model in the API image; multilingual | The free tier ended; continuing needs a card on file |
| Local sentence-transformers (bge-small, e5) (not pursued) | No network, free | Brings torch into the image (about 2 GB); CPU latency |
| OpenAI text-embedding-3, Gemini embedding | Long context (8k tokens), strong quality | Cost; another vendor |
| Domain fine-tuned embedder | Best for part numbers and units | Needs training data we do not have yet |

Changing the embedding model always means re-embedding every chunk, because vectors from different models are not comparable (we saw "expecting 384, got 768"). That is why there is exactly one embedding factory in `src/models/embed.py`, used by both ingestion and retrieval. Re-embedding is cheap (one API call per chunk); re-summarizing is the expensive step, and the two are independent.

A known weakness of every dense embedder: part numbers (`LM2596S-5.0`) and exact parameter names are matched poorly. Hybrid search (section 6) addresses this, not a bigger model.

**How to defend it:** "Moving embeddings to a hosted API took torch out of the serving path, so the API container is small and starts fast. I accept a network call per query. The 512-token limit is the real constraint, and I handle it by capping summary length rather than buying a bigger model."

**Owner (2026-11-13):** keep watsonx Granite 278M. A local sentence-transformers model is not pursued, because it would put torch back into the API image.

**Owner (2026-12-06):** the watsonx free tier ended and no card goes on any provider, so the same model moved to a private Hugging Face Space (Gradio on ZeroGPU, the free hardware; Docker and CPU Basic Spaces are paid). OpenRouter does not host the model, and Hugging Face's hosted inference has no free credit for free accounts. The Space's vectors were checked against 20 stored ones from all six documents: cosine similarity 0.999982 or more, so nothing was re-embedded.

**Status:** keep the model. Torch and transformers were removed from the image (Checkpoint 1, done); they run in the Space instead.

## 5. Vector store

**Decided (2026-11-12): Postgres + pgvector**, replacing Chroma and also holding application data.

**Today (2026-11-23):** Postgres with pgvector on Neon. The API and ingestion read and write only Postgres; the `production` branch was filled by copying the Chroma store on 2026-11-24, and the Chroma files were then deleted.

| Option | Strengths | Weaknesses |
|---|---|---|
| Chroma embedded (until 2026-11-23) | Zero ops; one directory; perfect for a read-only demo corpus | No concurrent writers; the store lives inside the container, so uploads are lost on redeploy; no joins with application data |
| Chroma on a Railway volume | Uploads survive redeploys | Volumes force one replica and cause downtime on redeploy; still no relational data |
| Postgres + pgvector (chosen, in use) | One database for vectors and application data; SQL joins ("chunks of documents this user uploaded"); transactions; full-text search for hybrid retrieval; HNSW up to 2,000 dimensions; managed backups | You manage indexes and migrations; slightly more setup |
| Qdrant, Weaviate, Pinecone | Built for vectors: filtering, quantization, scale | A second database next to Postgres anyway; vendor or ops cost |

The deciding factor is the upload feature. Once users upload documents, we need document records, job status, chat history, the cache, and later users. That is relational data, and it must live in a real database anyway. With pgvector the chunks live in the same database, so deleting a document deletes its vectors in one transaction, and hybrid search is a single SQL query. At our scale (thousands of chunks, not hundreds of millions) pgvector's performance is not a concern.

### Migrating without rebuilding

Each Chroma record already holds everything a pgvector row needs:

| Chroma field | Postgres column |
|---|---|
| `id` | `chunks.id` |
| `document` (the summary) | `chunks.summary` |
| `embedding` (768 floats) | `chunks.embedding vector(768)` |
| `metadata.raw_text`, `metadata.tables_html` | `chunks.raw_text`, `chunks.tables_html` |
| `metadata.image_paths` | one row per path in `images` |
| `metadata.chunk_id` | `chunks.chunk_id` |
| `has_table`, `has_image` | not stored; worked out from `tables_html` and `images` |
| `metadata.source` | `documents.source`, referenced by `chunks.document_id` |

So the migration is a one-off copy: `collection.get(include=["documents", "embeddings", "metadatas"])` and a bulk insert. It needs **no summarizer and no embedding calls**, because the embedding model stays the same. Figure JPEGs stay on disk under `dbv2/images` and are referenced by path.

`exports/` is a second, independent copy of the summaries. If the database were ever lost, Postgres could be rebuilt from `exports/` with only embedding calls (cheap), still without a summarizer.

What would force real re-work:

- **Changing the embedding model** means re-embedding every chunk. That costs only embedding calls.
- **Changing chunk boundaries** (a different chunk size, or page-level chunks) means new chunks, so new summaries. This is the only case that needs the summarizer for the existing corpus.
- **Adding page numbers and bounding boxes** to existing chunks needs re-extraction with `unstructured`. If chunk boundaries stay the same, the old summaries can be reused.

Verification, done 2026-11-23:

- The copy script (`scripts/chroma_to_postgres.py`, deleted afterwards; see git history) read every row back after the copy: ids, text, tables, figure paths and embeddings were identical, bit for bit.
- A comparison script (`scripts/compare_search.py`, also deleted) sent the 76 golden-set questions to both stores with the same question embedding. The final 5 after MMR matched on all 76, in order; the nearest 20 matched on 75, and the 76th had two chunks at exactly the same distance at ranks 20 and 21. Postgres breaks such ties by record id.
- One real difference was found and fixed on the way: LangChain's Chroma returns MMR's picks in nearest-first order, not in the order MMR picks them. That order decides the `C1`..`C5` labels and which figures fit the image cap, so `search_postgres` sorts the same way.

**How to defend it:** "Chroma was right for a fixed corpus baked into an image. Uploads turn this into a multi-document, stateful system, and keeping vectors next to the document records in Postgres removes a whole class of consistency bugs. Because summaries and embeddings are stored artifacts, the migration was a data copy, not a rebuild, and I proved it by comparing what both stores return for the same 76 questions."

**Status:** Checkpoint 6 done (2026-11-24): reads and ingestion run on Postgres, `dev` and `production` hold the same data, and Chroma is deleted.

## 6. Retrieval

**Today:** hybrid search with `k=5` (`src/retrieval/search.py`, since 2026-12-03): the 50 nearest chunks by cosine distance and the 50 best by BM25, merged with RRF (`k=60`). BM25 runs in SQL over a generated `tsvector` column with a GIN index (migration 0002), using the evaluation's word rule, so it ranks exactly as the measured in-memory version did. Hybrid is the only search the API ships (`RETRIEVAL_SEARCH_TYPE` was removed on 2026-12-05; MMR, the old baseline, lives only in `evals/shared/mmr_search.py`, and `similarity` and `similarity_score_threshold` were removed on 2026-12-04, unused), and its parameters are environment variables, so the evaluation set can compare them without code changes. Every retrieved chunk's text and tables reach the prompt, so `top_k` (default 5) is the context size, and at most `max_images` figures (default 3) are sent, in chunk order. Until 2026-11-15 the prompt silently used the text of only the first 5 of 10 chunks but the images of all 10.

| Option | Strengths | Weaknesses |
|---|---|---|
| Plain similarity top-k | Simplest; the most relevant chunks | Near-duplicates (the same table on two pages) crowd out other evidence |
| MMR (live until 2026-12-03) | Diversity across sections | Can push out the second-best relevant chunk; the lambda setting is a magic number. Measured lowest of all methods (63%) |
| Hybrid: pgvector plus BM25 in SQL, fused with RRF (chosen, live since 2026-12-03) | Exact matches on part numbers, pin names, and parameter symbols; 85% of questions against 63% for MMR, no model call | Two queries per question; BM25 written in SQL rather than taken from an engine |
| Similarity score threshold | Drops weak matches instead of always returning k | Can return no chunks; the threshold must be tuned on the evaluation set |
| Cross-encoder reranker on the top 20 to 30 (future option) | Large precision gains | An extra model call per query; a general-purpose reranker can lower precision on technical text, so test it first |
| Query rewriting: multi-query or HyDE (to research) | Bridges wording gaps between the question and the summaries | One extra LLM call before retrieval |
| Parent document, small-to-big (to research) | Match on small chunks, answer from the whole section | Needs a parent id on every chunk |
| Metadata filtering by document or document type (to research) | Required once users have their own documents | Needs a document ID on every chunk |

pgvector has no built-in MMR. Fetch the 20 nearest rows in SQL and apply MMR in Python. It is about 15 lines of code and easy to explain.

For datasheets, hybrid search is the most valuable addition, because questions contain literal tokens ("VREF", "TLV1117-33", "θJA") that dense embeddings blur.

**How to defend it:** "MMR avoids sending the model five copies of the same table. The next improvement is hybrid search, because engineers search with exact symbols, and I would justify it with the evaluation set rather than intuition."

**Owner (2026-11-13):** go hybrid once on Postgres, since Postgres gives full-text search for free. Metadata filtering by document and by document type is wanted, but the design (which fields, who sets the type, how the UI exposes it) still needs thought.

**Owner (2026-11-15):** the search type and its parameters are settings, so the evaluation set decides between them. Re-ranking (for example, pool 20 and re-rank to 5) waits until the first evaluation results show it is needed. The common pattern is to retrieve 20 to 100 candidates and re-rank to 3 to 10.

**Status:**
- Search type configurable (Checkpoint 2, done).
- Replace the hidden 5-chunk limit with `top_k` and an image cap (Checkpoint 2, done).
- Add document filtering (Checkpoint 7).
- Add hybrid search after the migration (done 2026-12-03).

**How BM25 got into Postgres (2026-12-03).** Three ways were weighed. ParadeDB's `pg_search` extension gives real BM25 in Postgres, but Neon refuses it ("deprecated and no longer allowed"). Postgres's own `ts_rank` has no rarity term (idf), so a word in every chunk counts as much as a part number. Keeping BM25 in Python means holding every chunk's words in the API's memory and reloading on each upload. Chosen: the BM25 formula in one SQL query over a generated `tsvector` column. Postgres's own word splitter breaks hyphenated part numbers differently from the evaluation's rule (only 41 of 82 questions got the same top 5), so the column is built with the evaluation's rule (`search_words()` in migration 0002), after which all 82 match. Hybrid search on the datasheets the user chose or names waits for document scoping (Checkpoint 7); HyDE was not shipped, since Question + HyDE found 72 of 82 against 70 for the plain question, a gain within noise (+2.4 points, interval -3.7 to +8.5) for a model call per question.

## 7. Generation

**Today:** Gemini 3.5 Flash-Lite through `langchain-google-genai`. It uses fixed sampling, so no temperature is sent and answers can vary slightly between runs. The prompt contains chunk text, tables as HTML, and images as base64 `image_url` blocks (`src/retrieval/generate.py`). An optional `llm` object on `/v1/query` lets the caller pick another provider and model with their own API key (`config/providers.py`). Both paths build their client with `create_llm` in `src/models/llm.py`.

| Option | Strengths | Weaknesses |
|---|---|---|
| Gemini Flash-Lite (current, chosen) | Cheap, fast, native image input, long context | Weaker multi-step reasoning on electrical calculations |
| Larger models (Gemini Pro, Claude, GPT) | Better reasoning and calculation | Cost and latency |
| Local VLM | Private | Slow on a laptop; weak at long multimodal prompts |
| Calculations in code (tool calls) | Exact arithmetic with units | Needs a tool loop; belongs to a later phase |

Images are expensive in tokens. `max_images` caps them (default 3, `GENERATION_MAX_IMAGES`). Sending figures only when the question looks visual ("graph", "curve", "figure", "pinout") is a cheap improvement.

The default and custom-provider paths are one function that receives an LLM object (`answer_query_stream`, merged 2026-11-15). A model the catalogue marks text-only (the Groq and Hugging Face models) is sent the text and tables without figures, so it answers from the summaries alone; figure questions are best asked of a vision model.

**Reasoning control (dropped 2026-11-15, deferred).** Many current models can "think" before answering. `/query/custom` used to ask for it with a prompt instruction (`<think>` tags), which does not change how the model works and only adds text, so the option was removed and each provider's default applies. The real control is each provider's native setting, which LangChain exposes as one parameter, `reasoning_effort`, with different allowed values per model (findings in `AGENTS.md`, Checkpoint 2). Reasoning tokens count against `max_tokens`, so a 512-token budget can leave no room for the answer: on 2026-11-15 Groq GPT-OSS returned an empty answer that way. Each catalogue model therefore has a `default_max_tokens` (2048 for models that reason by default, 512 otherwise) used when the caller does not set one. For lookup questions over a datasheet, little or no reasoning is the right default; calculations (for example, a resistor value from a formula) are where it would pay off, and the evaluation set should show whether it is needed.

**How to defend it:** "Low randomness because this is lookup, not creativity (the default model fixes its own sampling, so no temperature is sent). A small multimodal model because most questions are retrieval-bound: if the right table is in the prompt, a small model reads it correctly. The provider is injectable so the same pipeline can be evaluated against several models."

**Owner (2026-11-13):** Gemini Flash-Lite works well enough; do not change the default model now.

**Status:** the two paths are merged (Checkpoint 2, done). The `thinking` option is dropped (Checkpoint 2, done); native reasoning control is deferred.

## 8. API layer

**Today:**
- One FastAPI app in `api/main.py` with seven endpoints.
- `RAGService` loads the store once and is shared through `app.state`.
- Synchronous LangChain calls run in `asyncio.to_thread`.
- Figures are served from disk at stable URLs, `/v1/images/{record_id}/{position}` (since 2026-11-16; before that an in-memory `ImageRegistry` kept them for 30 minutes under a per-response id). Responses still carry every figure as base64 until 6d-2.
- Errors are real HTTP statuses (since 2026-11-15): 502 for a failing or silent model provider, 503 when the store cannot load, 422 for an unknown model, and a generic 500 otherwise. Before that a provider failure was a 200 with a "Sorry..." answer.
- The two query routes need a signed-in user (401 without a valid Clerk session token) and spend a daily budget of model tokens; questions and retrievals have burst limits (429 with `Retry-After`), since 2026-12-03; see section 16.

**Decided (2026-11-12):**

| Change | Why | Cost |
|---|---|---|
| Routers in `api/routers/` | Each file explains one area; `main.py` reads as a table of contents | None; paths stay the same |
| Remove `images_base64` from responses | Responses shrink by megabytes; the UI already loads images by URL | Breaking for clients that read base64 |
| Stable image URLs `/v1/images/{record_id}/{position}`, served straight from disk | Cacheable, survive restarts, work across replicas; deletes `ImageRegistry` and its memory growth | Breaking for clients that stored old URLs |
| One `POST /query` with an optional `llm: {provider, model, api_key}` object, replacing `/query` and `/query/custom` | One code path to explain and test; the default LLM is used when `llm` is absent | Breaking for `/query/custom` callers |
| `POST /query/stream` with the same body as `/query` | Long questions and options do not belong in a URL (logs, length limits); one schema for both | Browser `EventSource` supports only GET, so clients read the stream with `fetch` or `httpx` |
| Real HTTP errors: 422 for bad input or an unknown model, 404 for unknown images, 502 when the LLM provider fails, 503 when the store is not ready | Clients and monitoring can tell failure from an answer; the UI can show the reason | The UI must handle error codes |

The API key in the `llm` object travels in the request body over HTTPS. It must never be logged or stored, and it must never appear in traces. Enforced 2026-11-16: the field is a Pydantic `SecretStr`, 422 bodies do not echo rejected values, and offline tests check that the key reaches neither the logs nor the trace runs of a real `ChatOpenAI` client.

**Decided (2026-11-13): a `/v1` prefix** on every endpoint except `/` and `/health`. It lets the API change later (`/v2`) without breaking clients, at the cost of slightly longer URLs. Health stays unversioned because uptime probes and Render's health check should not break when the API version changes.

### Planned endpoints

| Endpoint | Replaces | Checkpoint | What it does |
|---|---|---|---|
| `GET /` | same | 2 | Index of endpoints and a link to `/docs` |
| `GET /health` | same | 2 | Store loaded or not; 503 while loading |
| `POST /v1/retrieve` | `POST /retrieve` | 2 | Chunks only, no answer |
| `POST /v1/query` | `POST /query` and `POST /query/custom` | 2 | Chunks plus an answer. An optional `llm` object picks the model; without it the default Gemini model is used |
| `POST /v1/query/stream` | `GET /query/stream` | 2 | Same body as `/v1/query`, answer streamed over SSE |
| `GET /v1/images/{record_id}/{position}` | `GET /images/{response_id}/{index}` | 2 | One figure as JPEG, read from disk |
| `GET /v1/providers` | the UI importing `config/providers.py` | 4 | Providers and their models, for the model picker |
| `GET /v1/documents` | the UI reading `exports/` | 4 | Indexed documents with chunk counts |
| `GET /v1/documents/{document_id}/chunks` | the UI reading `exports/` | 4 | Every chunk of one document, for the chunk explorer. Removed on 2026-12-07: the library opens the PDF instead, and chunk summaries are internal |
| `GET /v1/documents/{document_id}/pdf` | new | 7 | The original PDF, for showing a cited chunk's `regions` on its page; Range requests give 206 |
| `POST /v1/documents` | new | 7 | Upload a PDF; returns 202 with a document id and status `queued` |
| `GET /v1/documents/{document_id}` | new | 7 | Ingestion status (`queued`, `processing`, `ready`, `failed`), pages, chunk count |
| `DELETE /v1/documents/{document_id}` | new | 7 | Remove a document with its chunks and images |
| `POST /v1/queries/{query_id}/feedback` | new | 6 | Thumbs up or down plus a comment on one answer |

Request body shared by `/v1/query` and `/v1/query/stream`:

```json
{
  "query": "What is the dropout voltage of the TLV1117 at 800 mA?",
  "top_k": 10,
  "max_images": 4,
  "document_ids": ["tlv1117"],
  "llm": {"provider": "groq", "model": "openai/gpt-oss-20b", "api_key": "...", "temperature": 0, "max_tokens": 1024}
}
```

`document_ids` arrives in Checkpoint 7; until then all documents are searched.

Response changes:
- **Removed:** `images_base64` and `response_id` (done 2026-11-16).
- **Added, as the features arrive:**
  - `query_id` (Checkpoint 6), to attach feedback;
  - `cached` (Checkpoint 8);
  - `score`, `document`, and `page` on each chunk;
  - `image_urls` built from `record_id`.

`record_id` is the store's record id, a UUID, so it is globally unique. Neither `chunk_id` can key a figure: the stored one restarts at 1 in every document (78 distinct values across 270 records), and the one in the response is a 1-based position within that response.

Stream events for `/v1/query/stream`:

| Event | Data |
|---|---|
| `retrieval` | The chunks, as in `/v1/retrieve` |
| `token` | One piece of the answer |
| `done` | Usage, latency, and cost |
| `error` | Status and message, sent instead of `done` when the provider fails mid-stream |

Errors are returned as JSON with a `detail` field:

| Status | When |
|---|---|
| 404 | An unknown image, document, provider, or model |
| 413 | An upload that is too large |
| 422 | Invalid input |
| 502 | The LLM provider failed or rejected the key |
| 503 | The store is not ready yet |
| 504 | The provider timed out |

How FastAPI fits with LangChain: build the LLM, retriever, and later any LangGraph graph once in the lifespan handler and store them on `app.state`. In handlers, `await chain.ainvoke(...)` for a full answer and `async for chunk in chain.astream(...)` wrapped in a `StreamingResponse` for SSE. Synchronous-only code goes through `asyncio.to_thread` so one slow request does not block the others.

**How to defend it:** "Handlers are thin and the service owns the expensive objects, so the code is testable without HTTP and the event loop never blocks. I changed the API shape only where the old shape caused real problems: base64 bloat, image URLs that died with the process, two endpoints doing the same work, and failures disguised as answers."

**Owner (2026-11-13):** keep the planned endpoints as proposed. The owner may review them with another agent before Checkpoint 2 starts.

**Status:** Checkpoint 2.

## 9. Frontend

**Today:** a Next.js (App Router) site in `frontend/`, written in TypeScript and deployed on Vercel: the homepage, the Ask workspace and the document library. The browser calls the site's own `/api/rag` proxy, which forwards an allowlist of API routes to the Render API, so the API is never called cross-origin. The Streamlit dashboard it replaced was removed on 2026-11-30.

| Option | Strengths | Weaknesses |
|---|---|---|
| Streamlit (used until 2026-11-30, then removed) | Python only; fast to build inspection tools | Reruns the script on every interaction; awkward for streaming chat and uploads at scale; hard to make look like a product |
| React with TypeScript on Next.js (chosen) | A real product UI; proper streaming and file upload | A second language and build system |
| Gradio | Very quick chat and upload demos | Less control |

For this phase Streamlit is right: the goal is an explainable backend, and the UI is a client of the API. Strict separation (HTTP only) is what makes swapping the UI later cheap.

**How to defend it:** "The UI is deliberately a thin HTTP client, so the backend is the product and the UI is replaceable. Streamlit let me build inspection tools for chunks and retrieval quickly, which matters more than polish at this stage."

**Owner (2026-11-13):** the product UI will be a React and TypeScript app in a later phase. Next.js or a plain Vite single-page app is decided when that phase starts. Streamlit stays as the internal inspection tool.

**Owner (2026-11-30):** the Streamlit dashboard is removed. The Next.js site covers asking and browsing, and keeping two UIs on one API meant every API change was made twice. Streamlit is kept only for the local golden-set review page (`evals/dataset/review.py`).

**Status:** Next.js is the one UI; the Streamlit dashboard is removed (2026-11-30).

## 10. Main database

**Decided (2026-11-12): Postgres + pgvector**, one database for everything.

**Today:** none. There is nowhere to record documents, ingestion jobs, chats, queries, answers, or feedback.

Planned schema:

```
documents  (id, name, filename, sha256, pages, status, created_at)
chunks     (id, document_id, page, bbox, raw_text, tables_html, summary, embedding vector(768))
images     (id, chunk_id, position, path)
chats      (id, created_at)                      -- user_id added when auth arrives
queries    (id, chat_id, question, model, top_k, created_at, latency_ms, tokens, cost, cached)
retrievals (query_id, chunk_id, rank, score)
answers    (query_id, text, error)
feedback   (query_id, rating, comment)
cache      (id, question, question_embedding vector(768), part_numbers, model, top_k,
            corpus_version, answer, created_at)
```

The `queries`, `retrievals`, and `answers` tables turn every real question into evaluation data and give the semantic cache something to read. A `users` table comes with auth in a later phase.

Hosting options:

| Option | Strengths | Weaknesses |
|---|---|---|
| Railway Postgres (not pursued) | Same platform as the API would have been; private networking | The API runs on Render, so no private network; the free offer is a one-month trial; pgvector needs the template image |
| Render Postgres (not pursued) | Same platform as the API; internal network, no public hop | The free database expires after a short period; paid plans for a lasting one |
| Neon (chosen) | Serverless Postgres, pgvector built in, point-in-time restore, branching (a throwaway copy of the database per test), generous free tier | Cold start of a second or so on the free tier after idle |
| Supabase | Postgres plus pgvector plus auth and file storage (useful for uploaded PDFs and later users) | More platform than we need now; free projects pause after a week idle |

Migrations with Alembic so the schema is versioned in git. Use SQLAlchemy Core or a thin repository module, not a heavy ORM, so queries stay readable.

**How to defend it:** "A RAG system without a database cannot answer basic product questions: which documents exist, what users asked, what failed. I added Postgres for that, and used pgvector so vectors live in the same transaction as the document they belong to."

**Owner (2026-11-13):** Railway Postgres, tentatively, because the API is planned for Railway too. Hosting as a whole is still open and will be discussed before Checkpoint 6.

**Owner (2026-11-22):** Neon. The API is on Render, not Railway, so Railway's private networking no longer applies, and Neon's free plan lasts while Railway's is a one-month trial. Put the Neon project in the same region as the Render service, and use the pooled connection string (prepared statements off with psycopg 3).

**Status:** Checkpoint 6. Host: Neon.

## 11. Semantic cache and router

**Idea:** before retrieval, embed the question and look for a previous question with cosine similarity above a threshold (start near 0.95). On a hit, return the stored answer. With pgvector the cache is just another table with a vector index.

Rules that make it safe for datasheets:

- **Part numbers must match exactly.** "Max current of LM317" and "max current of LM337" are semantically almost identical and have different answers. Extract part-number-like tokens and require equality.
- **The cache key includes the model, `top_k`, `max_images`, and a corpus version.** Uploading or re-indexing a document bumps the version and invalidates stale answers.
- **Never cache failures.**
- Return `cached: true` in the response so it is visible.

**Router model (optional):** a small classifier, or a cheap LLM call, decides whether a question needs retrieval, is a cache hit, or is a chit-chat or clarification question. It saves cost, but every misroute is a wrong answer, so it must be measured on the evaluation set before it is trusted.

**How to defend it:** "Repeated questions are common on a fixed document. The risk is false hits on near-identical part numbers, so the cache combines semantic similarity with exact identifier matching and is versioned by corpus."

**Status:** Checkpoint 8.

## 12. Observability

**Today:** LangSmith tracing on generation, with the figures sent to the model attached to the run (`src/retrieval/generate.py`). Each query is one trace: `AnswerQuery` (inputs: the question; output: the answer and usage; metadata: the provider and model) with `RetrieveChunks` and `GenerateAnswerStream` under it, and LangChain's model run, which carries tokens and cost, under that. The traced functions are generators, so each run lasts as long as the stream (fixed 2026-11-15; before, runs closed before the first token and recorded a stream object as output). Logs go to stdout and `logs/pipeline.log`.

LangSmith is good for inspecting single requests. It does not replace an evaluation set or request logs in the database. Keep it, keep it optional (tracing off when no key is set), and stop writing debug files such as `last_prompt.txt` from the request path.

**Status:** keep. Clean up debug writes (Checkpoint 1).

## 13. Deployment

**Today:** a Docker image on Render (on Railway until 2026-11) holding the API code and the figure files in `dbv2/images`. The data lives in Postgres on Neon, reached with `DATABASE_URL`. Vercel hosts the UI (the Next.js site).

Until 2026-11-13 the image also installed CPU torch, transformers, and the OpenCV system libraries. They were left over from the local embedding model. Embeddings are now an API call (watsonx.ai until December 2026, our Hugging Face Space since) and nothing in the backend imports any of them, so they were removed.

After the migration the API container becomes stateless: vectors and data live in Postgres, so the API can be rebuilt or scaled freely.

| Option for figure images and uploaded PDFs | Strengths | Weaknesses |
|---|---|---|
| Baked into the image (current, for the fixed corpus) | Simple, reproducible | New uploads cannot be stored |
| Persistent disk (Render or Railway) | Uploads persist | Single replica; redeploy downtime |
| Object storage (S3, Cloudflare R2, Supabase Storage) | Stateless API; any number of replicas | One more service and credentials |

### Where figure images live: files, not database rows

The standard practice is to store **bytes in file or object storage and metadata in the database**. Images and PDFs are not stored inside Postgres.

- **The database** holds one `images` row per figure: `chunk_id`, `position`, `page`, `bbox`, width, height, and a `storage_key` (a path today, an object key later).
- **The bytes** live on disk now (`dbv2/images/`) and in object storage once uploads arrive (Checkpoint 7).

Why not `bytea` columns in Postgres:
- Every backup, restore, and replica carries the image bytes.
- Rows get large and slow down queries that never needed the image.
- Database storage costs far more per GB than object storage.
- The image cannot be served from a CDN.

Postgres can store binaries, and for a few hundred small JPEGs it would work. It just stops scaling at exactly the moment uploads start.

The URL is what stays stable, not the storage. `GET /v1/images/{record_id}/{position}` is the contract. Behind it:
- **Checkpoint 2:** the handler builds the file path from the chunk's stored `image_paths`.
- **Checkpoint 6:** it looks up `storage_key` in the `images` table.
- **Checkpoint 7:** it may redirect (307) to a short-lived signed object-storage URL.

Clients never notice any of these changes.

**Status:**
- Removed torch, transformers, and the OpenCV system libraries (Checkpoint 1, done).
- `.dockerignore` is an allowlist, so the image holds only `api/`, `src/`, `config/`, and `dbv2/`; 1.34 GB down to 1.17 GB (Checkpoint 1, done).
- Decide image and PDF storage with uploads (Checkpoint 7). Owner asked on 2026-11-23 whether figures should move into Postgres; the answer recorded here stands: bytes go to object storage (Cloudflare R2, S3 or Supabase Storage) when uploads arrive, `images.path` becomes a storage key, and the database never holds the bytes. Until then the shipped figures stay in `dbv2/images`, baked into the image.
- Original PDFs went to object storage on 2026-12-04, for the PDF viewer (`GET /v1/documents/{document_id}/pdf`). Baking them into the image was rejected because every new document would need a new image and an upload could never be served; loading them from the publishers' sites was rejected because those send no CORS header, so pdf.js cannot read them, and because their links follow the latest revision while the stored `regions` were measured on one exact file (TI's `lm317.pdf` was already 130 KB larger than the ingested copy). The bucket is private Backblaze B2, chosen because its free 10 GB needs no card and it speaks the S3 protocol, so moving to R2 or S3 is a change of the `STORAGE_*` settings. The API redirects to a 15-minute signed link, so the PDF bytes never pass through Render or Vercel.
- Set the database variables on Render (Checkpoint 9).

## 14. Testing and evaluation

**Today:** pytest tests that mock external services, plus an evaluation suite in `evals/` built on `evals/dataset/golden_set.json`: 82 questions (27 text, 22 table, 14 figure, 13 not stated, 6 selection), each with its expected answer, key facts, pages and the chunks that hold the answer. The owner approved every question, and an outside audit then corrected it against the PDFs (2026-12-02, below). One command runs it (`python -m evals.run`: retrieval, answers, grade, report); how to run each part is in `CONTRIBUTING.md`, "Evaluation".

Unit tests prove the code does what it says; they do not prove answers are right. The evaluation set does that, measuring:
- **retrieval**: whether the chunks that hold the answer reach the model (the `retrieval` stage, `experiments/compare_retrieval.py`);
- **answers**: whether the answer agrees with the expected one (the `grade` stage), checked two ways and kept apart, by a code check of the key facts (`graders/code/`) and by a local model (`graders/model/`);
- **component selection**: whether the right parts are chosen from their ratings (`experiments/select_parts.py`).

The Postgres migration did not need it: it copied the same embeddings under the same record ids, so it was checked by comparing the record ids pgvector and Chroma return for the same questions, which is stricter than a hit rate (decided 2026-11-21).

**Scoring rules.** A question is a retrieval hit when a chunk holding its answer is among the 5 the model sees. A selection question needs one from every candidate datasheet, and a question whose answer is split across chunks (`needs_all`: trip and reset temperatures, one efficiency per version, one chunk per filter type) needs every one. Key facts match whole values only, after LaTeX, number words, units and spacing are normalised, so `24` does not count inside `240`. Each question is about 1.2 points of an overall rate, so leads are judged with a paired bootstrap interval (`evals/shared/stats.py`): the questions are redrawn 10,000 times and a lead counts as real when the 95% interval stays above zero.

**The golden-set audit (2026-12-02).** An outside audit checked all 82 questions and 140 chunk references against the PDFs; its claims were verified against the PDF text layer, the exports and the saved runs before anything changed:
- two chunks had been misread at extraction: `lm317` chunk 25 had `1.25V + 240` for the PDF's `1.25V ÷ 24Ω` (p. 20), and `tlv1117` chunk 29 had `+25V` and `21000uUF` for `±25V` and `≥1000µF` (p. 21). Both were corrected in `exports/` and `dev` and re-embedded, as was `lm317` chunk 5, whose comparison table read "M317" and "LMS1 v" for the LM317's legacy and new chips; `production` keeps the old text until it is copied;
- the LM555 datasheet contradicts itself on supply (18 V in its recommended conditions on p. 4, 4.5 V to 16 V on pp. 5 and 15); the references now say so, and `selection-05` asks which 555 is consistently specified for 18 V (the SE555);
- `selection-04` cited efficiency measured at 3 A for a 1 A question and two chunks for the wrong output versions; it now cites only the 5 V version;
- the scorer had credited partial evidence and key facts had matched inside other numbers; the rules above fix both.

**Bookkeeping fixes (2026-12-02).** A second review of the scripts found results that could mix versions: the recorder kept any saved answer, even one that had failed or answered an older wording, so all three runs still held the old `selection-05` and answers made before the chunk fixes; a saved grade was reused while only the expected answer matched, even if the answer changed; and query variants were cached by question id alone. Now every answer line records the question it answered and a fingerprint of the stored corpus (`experiments/corpus_search.py:Corpus.fingerprint`), and the recorder answers again whatever errored, was reworded or was made on another corpus; every grade carries a hash of its exact prompt and grader model; and variants keep the wording they were made from. Versioning needs no extra tool such as DVC: the files are small enough for git, and the corpus lives in Postgres, which only a fingerprint can name. The same review fixed the key-fact check (a citation label such as `[C1]` counted as the number 1, `5` matched `5.5`, and `0.8 A` did not match `800 mA`) and removed a repetition of the question for keyword search in the Query2doc variants that never had an effect, since BM25 here counts each query word once. Answers cut off at the token limit are still graded as complete (two in the first MMR run, one in the second); flagging them needs the finish reason from `src/retrieval/generate.py`.

Its other suggestions (rewording questions so each answer fits one chunk, value-unit-condition pairs, finer rubrics for some figure and table questions) are worth doing before the set grows.

**Retrieval: which search finds the answer.** `experiments/compare_retrieval.py` runs every method with every query variant in memory over the 310 chunks (the methods are in `experiments/corpus_search.py`). Query variants come from Gemini 3.5 Flash-Lite at temperature 0, made once and saved in `query_variants.json`: a rewrite into a search query, a HyDE passage (what a datasheet might say), a HyDE written in the form of the stored summaries, and "q + X" variants that keep the question and add X (Query2doc). Share of the 82 questions whose answer chunks reach the model:

| Method | Question | Rewrite | q + rewrite | HyDE | q + HyDE | Summary-style HyDE |
|---|---|---|---|---|---|---|
| MMR 0.5 (live) | 63% | 56% | 60% | 66% | 67% | 68% |
| Similarity | 76% | 74% | 76% | 77% | 79% | 70% |
| Keyword (BM25) | 78% | 73% | 78% | 79% | 79% | 74% |
| Hybrid (RRF of the two) | 85% | 79% | 84% | 88% | 88% | 80% |
| Hybrid, datasheets the question names | 87% | 78% | 87% | 85% | 87% | 83% |
| Hybrid, datasheets the user chose | **89%** | 80% | 87% | 88% | 88% | 84% |

By type, for the plain question (text, table, figure, not stated, selection): MMR 81, 64, 71, 38, 17%; hybrid 93, 100, 86, 77, 17%; hybrid on the chosen datasheets 93, 100, 100, 77, 33%.

Hybrid on the chosen datasheets beats the live search by 25.6 points [15.9, 35.4]. Leaving out the 6 questions the prompts were tried on while being written (`--held-out`), the lead is 23.7 [14.5, 34.2]. Against hybrid on the plain question, no LLM variant is ahead (every interval spans zero, on both sets).

What went wrong first, and what the runs show:
- **MMR at 0.5 is the weakest method.** Each datasheet has 29 to 77 chunks; pushing for variety swaps the answer chunk for a neighbour.
- **A rewrite that replaces the question drifts.** Synonyms spread the query over several topics (tables with MMR fall from 64% to 36%). Keeping the question and adding the rewrite recovers it, as Query2doc (Wang et al. 2023) reports; drift from prompt-only rewriting is documented for dense retrieval (Kotte 2026).
- **HyDE helps embedding search, not hybrid**, and invents parts the question never named (an MCP3201 for AN699, an LMC555 for "a 555 timer").
- **Copying the summaries' form hurts.** 212 of the 310 summaries start "This chunk details"; a HyDE in that form scores lower, because the shared template, not the content, dominates its embedding. The same template sits in every stored vector, which may blur all embedding search; testing that means re-embedding.
- **Keyword search carries exact terms**: part numbers and the precise words "not stated" questions turn on (77% there against 38% for embeddings).

**Answers: does better retrieval give better answers?** The answers stage (then `record_answers.py`) ran all 82 questions through the real answer path (Gemini 3.5 Flash-Lite, up to 3 figures) with the live search and, through the evaluation-only `HybridRetriever`, with hybrid search; `grade_answers.py` graded every answer against the current expected answers:

| Search | Answer chunks reach the model | Graded correct | Gain over MMR [95% interval] | Key facts found |
|---|---|---|---|---|
| MMR 0.5 (live) | 63% | 62% | | 69% |
| Hybrid | 85% | 79% | +17.1 [+7.3, +26.8] | 85% |
| Hybrid, named datasheets | 87% | 79% | +17.1 [+6.1, +28.0] | 83% |

By type (graded correct, MMR / hybrid / hybrid named): text 74 / 93 / 81%, table 55 / 91 / 91%, figure 50 / 43 / 50%, not stated 92 / 92 / 100%, selection 0 / 33 / 50%. The retrieval gain carries through to the answers, tables most. Prompts grow from about 6,100 to 7,700 input tokens. Figure questions stay near 45% even when retrieval finds the chunk, so the next limit is how the model reads figures, or what their summaries say; part of it is the 3-figure limit, which takes figures in chunk order: in lm555-09 (both hybrid runs) and tlv1117-09 (hybrid named) the relevant chunk was found but ranked 4th or 5th, and its figure was cut (`figure_sent` in the grades). Across all runs no answer cited a chunk or figure it was not given; 172 figures were sent in the MMR run and 6 cited.

These runs were recorded twice on 2026-12-02, before and after the bookkeeping fixes below, on the same questions and almost the same corpus. Between the two, hybrid named moved from 89% to 81% on text questions and hybrid from 81% to 93%, while the totals stayed within 2 points: Gemini 3.5 Flash-Lite ignores temperature, so the same prompt can get a different answer. The bootstrap interval covers which questions the set holds, not this; a difference of a few points between two runs, or between the two hybrid runs, is not a finding. Gemini writes values in LaTeX (`$0.1\mu\text{F}$`), which the site should render or the prompt should forbid.

**How answers are graded.** The golden set holds an expected answer for every question, so the grader only has to say whether an answer agrees with it, which a small model does well. Qwen3.5-4B (4-bit, run on the Mac with MLX, the model local ingestion already uses) grades each answer correct, partial or incorrect with a reason, with no API calls and the same grade every run. Where the key-fact check is decisive (all facts or none), the two agree on 45 of 51 MMR answers, 55 of 59 hybrid and 52 of 57 hybrid named. Read one by one, each catches mistakes the other misses (string matching cannot see a value attached to the wrong part or a non-answer; the small model is sometimes too strict), so both run and their disagreements are read by a person. A fine-tuned reference-free judge, `kaushik-harsh-99/Qwen3.5-2B-RAG-Decision`, was tried first and dropped: its correctness scores separated right from wrong answers at an AUC of only 0.67 (95% interval 0.54 to 0.78; 0.5 is chance), while its context-relevance score tracked whether retrieval found the evidence (0.82). These are its scores of the 81 MMR answers it judged, set against labels redone on 2026-12-03 with the current grader and hit rule; 0.60 and 0.84 were measured against the labels before the golden-set audit.

**Component selection is not a search problem.** No search reliably gets every candidate datasheet's deciding chunk into 5 picks, and comparing 1.5 A with 3 A is arithmetic. `experiments/select_parts.py` does it in three steps:
1. Gemini reads each datasheet once and fills a spec card per variant (input and output range, current, headroom, efficiency with its conditions, temperature range), each value tagged with the chunk it came from, and every value is checked against that chunk (all printed there; none inferred);
2. per question, Gemini turns the requirement into numbers (Vin 12 V, Vout 5 V, 1 A, least heat), with the output as a range so "1.25 V up to 30 V" is checked at both ends;
3. plain code checks every variant, gives the reason each one fails, estimates heat for one output voltage (linear: (Vin - Vout) x I; switching: from the stated efficiency, printed with the conditions it was measured at, since the LM2596's are all at 3 A), and ranks what passes. A value a card lacks is reported as unverified, never passed.

It chooses the expected parts on all 6 selection questions. A fixed-output regulator with no usable dropout figure gets its headroom from its least recommended input minus its output (TLV1117-33: 4.7 - 3.3 = 1.4 V). The card prompt defines a variant as a version with different electrical ratings (asking for names "exactly as printed" produced every package and ordering code instead), and because extraction varies between runs, cards are saved and rebuilt only when their datasheet text changes. Built properly, the cards become a spec table filled at ingestion, so it belongs with uploads (Checkpoint 7).

**Learned weights do not help at this size (2026-12-02).** Every query variant searched both ways gives 14 rankings per question; instead of merging two with equal weight, each was given its own weight in the RRF sum, found by a search over weights from 0 to 3 and by logistic regression. Fitted and scored on the same 82 questions the weights reach 90 to 92%, but under 5-fold cross-validation (repeated four times) they score 88.4, 85.4 and 87.2% on all, named and chosen datasheets, against 85.4, 86.6 and 89.0% for plain hybrid; logistic regression scores 82.9, 79.3 and 80.5%, clearly worse on two of the three. The best weights also changed completely between settings. With about 100 labelled answer chunks, 14 weights fit noise; the experiment is worth repeating when the question set is far larger. It was a one-off script, not kept.

**Recommendation.** Hybrid search in Postgres (pgvector plus built-in full-text search, merged with RRF in one query), restricted to the datasheets the user chose or, failing that, the ones whose part number the question names, and no MMR: about 87 to 89% of answers reach the model against 63% today, and 79% of answers are correct against 62%, with no LLM call per question. Postgres's `ts_rank` is not BM25, so the in-database version is measured with these scripts before it replaces the live search. Query rewriting and HyDE are not worth a call per question here.

**How to defend it:** "Every retrieval change (chunk size, embedding model, hybrid search, cache threshold) is a trade-off I can only claim with numbers, so I built the evaluation set before optimising, audited it against the PDFs, and checked that a retrieval gain reaches the answers. A database swap that should change nothing is checked by comparing results directly."

**Status:** Checkpoint 5 done (2026-12-02): the reviewed and audited golden set, retrieval scoring and strategy comparison, recorded and graded answers for the live and hybrid searches, and the spec-card selector. Hybrid search moved into Postgres and became the live search on 2026-12-03 (section 6); restricting it to chosen or named datasheets waits for document scoping (Checkpoint 7).

## 15. Agent frameworks (LangGraph and others)

Out of scope for this phase. The current flow is a straight line (retrieve, then generate) and does not need a graph. LangGraph earns its place when there are loops and decisions: retrieve again if evidence is weak, call a calculator tool, ask a clarifying question, or check a schematic against several datasheets. When that time comes:

- the graph is compiled once in the FastAPI lifespan;
- it is invoked with `await graph.ainvoke(...)`;
- it is streamed with `graph.astream(...)` over SSE;
- its state is checkpointed in Postgres.

## 16. Sign-in and request limits

**Why now (2026-12-03).** Every question costs a model call on the server's Gemini key, and the API on Render is public: anyone who finds its URL can call `POST /v1/query` directly. A limit enforced only in the website would be decorative, so the API has to know who is asking.

**How people prove who they are.**

| Option | For | Against |
|---|---|---|
| No accounts, limit by IP address or cookie (not pursued) | Nothing to sign up for | Bypassed with a private window, a VPN or a phone; shared networks (a college Wi-Fi) block real users |
| Managed service: Clerk (chosen), Auth0, Firebase Auth, Supabase Auth, Neon Auth | Fastest to ship; specialists run sessions and Google sign-in; Clerk issues standard JWTs the API can verify with public keys | A vendor holds the user accounts; free-tier limits; less of the flow is code we can read |
| Library in the Next.js app: Auth.js, Better Auth (future option) | Free; users and sessions in our own Neon database; every step readable | More setup; we own session security and upgrades |
| Written by hand in FastAPI: passwords, hashing, tokens (not pursued) | Full control | The easiest way to get security wrong; password resets need an email service |

Sign-in is Google only: no passwords to store or reset, and one Google account is harder to farm than throwaway email addresses.

**How the API trusts the user.**

| Option | For | Against |
|---|---|---|
| The API verifies the Clerk session token (chosen) | Trusts no one: a token is valid only if Clerk's private key signed it, it has not expired, and it names this Clerk instance (`iss`) and this site (`azp`); no secret is shared with Render | One dependency (`pyjwt[crypto]`); the first request downloads Clerk's public keys |
| Trusted proxy: the site checks the session and forwards the user id with a shared secret (not pursued) | No JWT code in the API | Anyone holding the secret can claim to be any user; only the site can be a client |

**The limit.** 5 questions per user per UTC day with the server's key, counted in Postgres (`query_usage`, one row per user and day, so the count resets without a job). One upsert checks and counts together, so two questions sent at the same moment cannot both take the last place. A failed answer (provider error, empty answer, database lost) gives the question back. Questions with the user's own key in `llm` cost the project nothing and are not counted, though they still need sign-in. A global daily cap across all users was considered and not added. A lifetime limit of 3 was considered and replaced by 5 a day, because a first question is often a test and datasheet questions need follow-ups.

**From questions to tokens (same day).** Counting questions treats a 4,000-token answer and a 16,000-token one alike, and the median answer (7,200 tokens, almost all input: chunks and three figures) varies more by question than by user. So the daily limit became a token budget: 50,000 per user per UTC day, about seven median answers or three of the longest, at most about $0.02 a day per user at the default model's prices. The question cap was dropped.

| How to charge tokens | For | Against |
|---|---|---|
| Check, then charge after the answer (not pursued) | Simplest; exact | Questions sent together all pass the check before any is charged; a visitor who leaves mid-answer is never charged, though the model has read the prompt |
| Reserve, then settle (chosen) | The reservation is taken in the same upsert as the check, so concurrent questions count one after another; leaving mid-answer still costs the reservation | One more number to tune (`QUERY_TOKEN_RESERVE`, 8,000, near the median); the last answer of a day may go over the budget |
| Count tokens before calling the model (not pursued) | The input cost is known up front | Needs each provider's tokenizer; output is still unknown |

**Burst limits.** A daily budget does not stop someone sending thirty requests in ten seconds. Each kind of request gets a token bucket: it holds a few requests and refills at a steady rate, so a short burst passes but the long-run rate is capped. A leaky bucket was considered: it queues requests and lets them out at a fixed rate, which smooths traffic to a backend but makes a waiting user wait longer, when here a quick 429 with `Retry-After` is clearer. Fixed windows (N per minute) were not used because a burst at the end of one minute and the start of the next passes twice the limit.

| Where | Key | Limit | Why |
|---|---|---|---|
| `POST /v1/query`, `/v1/query/stream` | Clerk user id | 3 at once, one more every 20 s | A model call per request; signed in, so the user is the fair key. Own-key questions are included: retrieval still runs on the server |
| `POST /v1/retrieve` | Visitor IP address | 10 at once, one a second | Needs no sign-in, but calls the embedding Space for every question |
| Documents, chunks, figures, providers | none | none | Cheap database reads; a global per-IP limit was considered and not added |
| `/`, `/health` | none | none | Uptime probes and Render's health check |

The buckets live in the API's memory: one Render instance serves everything (`--workers 1`), and losing them on a restart only gives everyone a fresh burst. With more instances they would move to Postgres or Redis.

**Which IP address.** Every request reaches Render from Vercel's servers, so the address Render sees is Vercel's, shared by many visitors. The site's proxy names the visitor in `X-Visitor-IP`, which the API believes only alongside `RAG_PROXY_SECRET` (compared in constant time), because anyone calling Render directly could write that header. Other callers are known by the last `X-Forwarded-For` entry, the one Render's proxy adds.

**Request size on the server's key.** The budget learns an answer's cost only at its end, so a single question asking for 30 chunks and every figure could cost about 100,000 tokens, two days of budget, before anything stops it, and three such questions can start at once. Questions without `llm` are therefore capped at 10 chunks and 1 to 5 figures (`SERVER_KEY_MAX_TOP_K`, `SERVER_KEY_MAX_IMAGES`), with 422 above that; the defaults (5 and 3) are well inside. Sizing the reservation from the request was considered: fairer for large requests, but it needs a cost model per figure and still lets one question take a day's budget. Own-key questions keep the full request limits.

**The reset time.** The day still turns at 00:00 UTC (05:30 in India). The API sends `Retry-After` in seconds and the site shows the reset in the viewer's own time zone, so no server setting depends on where the users are. Moving the day boundary to Indian midnight was considered and left for later.

**Guests, and what the site shows (same day).** Forcing sign-in before the first question loses visitors who want to see an answer first, so a visitor without an account may ask 2 questions, then the site asks them to sign in. A guest is counted two ways, both in `query_usage`: per browser, by a random id the site's proxy keeps in an `HttpOnly` cookie (over all days), and per IP address per day (10, stored as a hash). The browser count alone is reset by clearing cookies or opening a private window; the IP count alone would make one campus network share 2 questions. The proxy sends both with `RAG_PROXY_SECRET`, so a caller who skips the site cannot pose as a guest. Guest questions are smaller (500 characters, 5 chunks, 3 figures, never their own key), because the guest limit counts questions, not tokens. A failed answer gives the question back. A per-browser limit alone and a lifetime per-IP limit were the alternatives.

What a member has left is shown as a percentage of the day's budget (`GET /v1/allowance`), not tokens, and the answers no longer carry their token counts, model, latency or cost: those numbers show how large the system prompt and the retrieved context are. They stay in the server's LangSmith trace.

**Later.** Once users upload their own PDFs (Checkpoint 7), authorization also means keeping each user's documents to themselves: the user id becomes an owner column on `documents`, and every search filters by it.

## Open decisions

1. Database host: decided 2026-11-22, Neon (section 10).
2. Summarizer for new uploads: research a hosted multimodal model, a local vision model, and multi-vector embeddings (section 3, Checkpoint 7).
3. Hosted Parse profile, `balanced` or `best`, measured on the evaluation set (section 1, Checkpoint 7).
4. Storage for uploaded PDFs and figure images: object storage (Backblaze B2, S3-compatible), decided for the corpus PDFs on 2026-12-04 (section 13); figures and uploads follow with Checkpoint 7.
5. Metadata filtering by document type: which fields and how they are set (section 6).
