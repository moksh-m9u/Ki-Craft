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

Ingestion is offline. A PDF is partitioned into elements (text, tables, images) by `unstructured`. The elements are grouped into chunks by section title, and a vision LLM writes one searchable summary per chunk. Only the summary is embedded (IBM watsonx Granite, 768 dimensions) and stored in Postgres with pgvector (Chroma until 2026-11-23). The original text, the tables (as HTML) and the figure paths are stored in the same rows; the figure files stay on disk.

At query time the question is embedded and pgvector returns 5 diverse chunks (MMR over the 20 nearest by cosine distance). The original text, tables, and images are read back with them and sent to Gemini as a multimodal prompt. FastAPI serves this as `/v1/retrieve`, `/v1/query` (an optional `llm` object picks the model), and `/v1/query/stream` (SSE), and the Next.js site in `frontend/` is the UI.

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

**Today:** `chunk_by_title` with max 3,000 characters, a new chunk after 2,400, and chunks under 500 combined (`src/ingestion/chunk.py`, `config/settings.py`).

| Option | Strengths | Weaknesses |
|---|---|---|
| By title (current, chosen) | Follows the document's own sections ("Electrical Characteristics", "Layout Guidelines"); tables stay with their heading | Long sections get cut at arbitrary points; very uneven chunk sizes |
| Fixed size with overlap | Simple, predictable token counts | Splits tables and spec rows mid-way, which is fatal for datasheets |
| Page-level | Matches how engineers cite datasheets; pairs naturally with page images | A page mixes unrelated topics; weaker matching |
| Element-level plus parent retrieval | Small units for matching, the whole section for the answer | More moving parts to explain |

There is an interaction with embeddings: the watsonx model accepts only 512 tokens, roughly 2,000 characters. 45 of the 270 summaries (about 17 percent) are longer than 2,000 characters and are silently truncated. An earlier count of 39 of 312 included the TLV1117 chunks twice and left out LM555. Either chunks and summaries must be shorter, or the embedding model needs a longer context.

**How to defend it:** "Datasheets are organised by section, and a question usually targets one section, so title-based chunking matches the structure. Fixed-size chunking would split electrical characteristics tables. I measured that about 17 percent of summaries exceed the embedding limit, so the next step is capping summary length."

**Owner (2026-11-13):** chunk by title only, for now.

**Status:** keep. Cap summary length for new uploads and measure the effect with the evaluation set (Checkpoint 5).

### The chunk type: our `Chunk`, not LangChain's `Document`

**Today:** one dataclass, `src/chunk.py:Chunk` (`record_id`, `source`, `chunk_id`, `summary`, `raw_text`, `tables_html`, `image_paths`), is the only chunk shape in the code. Ingestion builds it (without a record id), the exports in `json/` hold it, storing gives it its id, and retrieval, the prompt, the citation check and the API pass it. The query path switched to it during Checkpoint 6; ingestion followed on 2026-12-01, when the exports also stopped carrying figures as base64.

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

**Today:** for every chunk with tables or figures, a vision model receives the text, the tables, and the images and writes a summary (`src/ingestion/enrich.py`). The summary becomes the embedded `page_content`. `ENHANCEMENT_BACKEND` (or `scripts/ingest.py --backend`) picks the model: `huggingface` (GLM-4.5V on the Hugging Face router; the free credit is gone) or `local` (Qwen3.5-4B, 4-bit, served on the owner's Mac by `mlx_vlm.server`; added 2026-11-16).

Why summarise at all: a raw chunk might be a table of numbers that embeds poorly against a question like "what is the dropout voltage at 1 A". A summary written in words ("dropout voltage versus load current, 1.2 V typical at 800 mA") matches questions far better, and it describes figures that would otherwise be invisible to a text embedder.

| Option | Strengths | Weaknesses |
|---|---|---|
| Hosted VLM on HF router (GLM-4.5V, previous) (to research) | Strong vision, no local hardware | Free credit is gone; data leaves the machine; the provider can change or disappear |
| Gemini Flash-Lite (already used for generation) | Same key and vendor as generation; strong vision; cheap with a free tier; has an OpenAI-compatible endpoint, so `enrich.py` barely changes | Rate limits on the free tier; one vendor for two jobs |
| Local VLM on the M4 via mlx-vlm, Qwen3.5-4B 4-bit (chosen for local runs, 2026-11-16); larger Qwen-VL or Gemma models, Ollama, LM Studio (to research) | Free, private (works for NDA datasheets), reproducible, no credits to lose | Slower; a 16 GB machine limits the model to about 8B parameters at 4-bit; quality is somewhat lower on dense tables |
| No summary, embed raw text | Simplest; nothing to hallucinate | Figures are invisible; tables match badly |
| Multi-vector (embed both raw and summary) (to research) | Best recall | Twice the vectors; more to explain |

**What the model is given (2026-11-16).** Page decoration is removed before chunking: on `ne555.pdf` that was 44 running headers, 4 footers and 30 of 78 "figures", which were the TI logo (28 found by repetition, 2 more by the vendor words in `PDF_LOGO_WORDS`, where OCR had read only "instruments"). Left in, the header put the part list, document number and dates into most summaries, and the logo took figure slots both in the summary call and in the answer prompt (`max_images`). The running header is kept once as the prompt's `DOCUMENT` line, so a chunk can still name its part. The prompt asks for what is specific to the chunk, in plain text of at most about 200 words, with at most 3 questions and 3 search terms; `ENHANCEMENT_MAX_TOKENS` is 512, because the embedder reads only the first 512 tokens.

A summary can hallucinate. That is acceptable only because the answer is generated from the original content, not the summary. The summary's job is just to be found.

Both backends speak the OpenAI chat protocol, so one client serves both; only the base URL, the model id and three extra request fields differ (`ENHANCEMENT_BACKENDS` in `config/settings.py`). Any other OpenAI-compatible server (Ollama serves one at `http://localhost:11434/v1`) is one more entry.

The local backend is built for long unattended runs (for example a folder of PDFs overnight), so its failure modes are handled explicitly:

| Failure | Handling |
|---|---|
| Server not started | `check_enhancement_backend` fails before any PDF is parsed and prints the start command |
| Slow or hung call | `ENHANCEMENT_TIMEOUT_SECONDS` (300), then retried |
| Timeout, connection error, 429, 5xx | the OpenAI client retries `ENHANCEMENT_MAX_RETRIES` times (2) with exponential backoff |
| Still failing, or no text returned | `SummaryError`; that PDF writes nothing and the batch moves on. Re-running the same command skips PDFs whose export exists, so it resumes |
| Summary cut off at `ENHANCEMENT_MAX_TOKENS` | kept, with a warning; a partial summary still helps retrieval |
| Small model repeating itself | `LOCAL_ENHANCEMENT_REPETITION_PENALTY` (1.1) |
| Large figures using too much memory | `LOCAL_ENHANCEMENT_MAX_PIXELS` (1280 x 28 x 28); `ENHANCEMENT_MAX_IMAGES` caps figures per call |
| Reasoning spending the token budget | `LOCAL_ENHANCEMENT_THINKING` off |

Before 2026-11-16 a failed call silently stored the chunk's first 300 characters as its summary. That hid a dead provider: a whole document could be indexed with placeholder summaries and nothing would say so. Failing loudly is safer for a batch job.

The summarizer is needed only for **new** documents. The existing summaries are stored in Postgres and in `json/`, and they move to Postgres as they are (section 5).

**How to defend it:** "Summaries are an index, not a source. They translate tables and figures into the language people ask in, which raises recall, and the generator still reads the original so a bad summary costs recall, never correctness. Summaries are produced once and stored, so losing a provider never forces re-summarizing the corpus."

**Owner (2026-11-13):** keep the existing summaries exactly as they are (270, after the duplicate TLV1117 copy was removed on 2026-11-14; recorded as 312 at the time). For new uploads, three options go on the to-do list, each needing research before a decision:

1. **A hosted multimodal model** that accepts at least 5 to 6 images per request, so one chunk's figures fit in a single call. GLM-4.5V is the reference point; any comparable model through an OpenAI-compatible endpoint qualifies.
2. **A local vision language model.** Deep research is needed on both the serving framework (Ollama, LM Studio, mlx-vlm, llama.cpp) and the model (for example the Qwen-VL and Gemma families), judged on table reading, images per call, speed on the owner's 16 GB M4, and memory.
3. **Multi-vector embeddings**, embedding more than one representation per chunk (raw text and summary, or several vectors per chunk).

**Status:** option 2 works for local and batch ingestion (2026-11-16): Qwen3.5-4B on mlx-vlm. How its summaries compare with GLM-4.5V's on retrieval is still to measure with the evaluation set (Checkpoint 5). The summarizer for uploads in production stays open for Checkpoint 7.

## 4. Embeddings

**Today:** `ibm/granite-embedding-278m-multilingual` on watsonx.ai (eu-de), 768 dimensions, 512-token input with truncation (`src/embed.py`). It replaced a local 384-dimension Hugging Face model.

| Option | Strengths | Weaknesses |
|---|---|---|
| watsonx Granite 278M (current, chosen) | No model in the API image; small and fast; multilingual | 512-token limit; a network call per query; a cloud account dependency |
| Local sentence-transformers (bge-small, e5) (not pursued) | No network, free | Brings torch into the image (about 2 GB); CPU latency |
| OpenAI text-embedding-3, Gemini embedding | Long context (8k tokens), strong quality | Cost; another vendor |
| Domain fine-tuned embedder | Best for part numbers and units | Needs training data we do not have yet |

Changing the embedding model always means re-embedding every chunk, because vectors from different models are not comparable (we saw "expecting 384, got 768"). That is why there is exactly one embedding factory in `src/embed.py`, used by both ingestion and retrieval. Re-embedding is cheap (one API call per chunk); re-summarizing is the expensive step, and the two are independent.

A known weakness of every dense embedder: part numbers (`LM2596S-5.0`) and exact parameter names are matched poorly. Hybrid search (section 6) addresses this, not a bigger model.

**How to defend it:** "Moving embeddings to a hosted API took torch out of the serving path, so the API container is small and starts fast. I accept a network call per query. The 512-token limit is the real constraint, and I handle it by capping summary length rather than buying a bigger model."

**Owner (2026-11-13):** keep watsonx Granite 278M. A local sentence-transformers model is not pursued, because it would put torch back into the API image.

**Status:** keep. Torch and transformers were removed from the image (Checkpoint 1, done).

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

`json/` is a second, independent copy of the summaries. If the database were ever lost, Postgres could be rebuilt from `json/` with only embedding calls (cheap), still without a summarizer.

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

**Today:** MMR with `k=5` and `fetch_k=20` (`src/retrieval/search.py`). The search type is a setting (`RETRIEVAL_SEARCH_TYPE`: `similarity`, `mmr`, or `similarity_score_threshold`), and each type's parameters are environment variables, so the evaluation set can compare them without code changes. Every retrieved chunk's text and tables reach the prompt, so `top_k` (default 5) is the context size, and at most `max_images` figures (default 3) are sent, in chunk order. Until 2026-11-15 the prompt silently used the text of only the first 5 of 10 chunks but the images of all 10.

| Option | Strengths | Weaknesses |
|---|---|---|
| Plain similarity top-k | Simplest; the most relevant chunks | Near-duplicates (the same table on two pages) crowd out other evidence |
| MMR (current) | Diversity across sections | Can push out the second-best relevant chunk; the lambda setting is a magic number |
| Hybrid (Postgres full-text plus dense, fused with RRF) (chosen, after the migration) | Exact matches on part numbers, pin names, and parameter symbols | Tuning the fusion; free once on Postgres |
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
- Add hybrid search after the migration.

## 7. Generation

**Today:** Gemini 3.5 Flash-Lite through `langchain-google-genai`. It uses fixed sampling, so no temperature is sent and answers can vary slightly between runs. The prompt contains chunk text, tables as HTML, and images as base64 `image_url` blocks (`src/retrieval/generate.py`). An optional `llm` object on `/v1/query` lets the caller pick another provider and model with their own API key (`config/providers.py`). Both paths build their client with `create_llm` in `src/llm.py`.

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
| `GET /v1/documents` | the UI reading `json/` | 4 | Indexed documents with chunk counts |
| `GET /v1/documents/{document_id}/chunks` | the UI reading `json/` | 4 | Every chunk of one document, for the chunk explorer |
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

**Owner (2026-11-30):** the Streamlit dashboard is removed. The Next.js site covers asking and browsing, and keeping two UIs on one API meant every API change was made twice. Streamlit is kept only for the local golden-set review page (`evals/review.py`).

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

Until 2026-11-13 the image also installed CPU torch, transformers, and the OpenCV system libraries. They were left over from the local embedding model. Embeddings are now a watsonx.ai API call and nothing in the backend imports any of them, so they were removed.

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
- Set the database variables on Render (Checkpoint 9).

## 14. Testing and evaluation

**Today:** pytest tests that mock external services, plus `evals/golden_set.json` (82 questions) and `evals/score_retrieval.py`, which scores retrieval against it; the old `evals/testing.json` and its dashboard were deleted on 2026-11-24.

Unit tests prove the code does what it says. They do not prove answers are right. The evaluation set does that: for each question, the expected document, the expected page or chunk, and the expected answer.

Metrics:
- retrieval hit rate at k;
- answer correctness (an exact value match for numeric specs, LLM-judged for prose);
- the rate of correct "not stated in the document" refusals.

The Postgres migration does not need it: the migration copies the same embeddings under the same record ids, so it is checked by comparing the record ids pgvector and Chroma return for the same questions, which is stricter than a hit rate (decided 2026-11-21).

**Retrieval baseline (2026-12-02).** Recorded first on the draft questions; the owner approved all 82 the same day and `--reviewed-only` gives the same numbers, since no question changed. `python -m evals.score_retrieval` on the Neon `dev` branch, all 82 questions (27 text, 22 table, 14 figure, 13 not stated, 6 selection). "Final" is a correct chunk among the 5 the model sees; "pool" among the nearest 20 by plain similarity, before MMR; a selection question needs one from every candidate datasheet.

| Type | n | Final, MMR 0.5 (live setting) | Final, similarity | Pool (nearest 20) | MRR |
|---|---|---|---|---|---|
| text | 27 | 85% | 93% | 100% | 0.79 |
| table | 22 | 73% | 86% | 100% | 0.69 |
| figure | 14 | 71% | 86% | 93% | 0.68 |
| not stated | 13 | 38% | 38% | 92% | 0.29 |
| selection | 6 | 0% | 17% | 17% | 0.04 |
| **all** | 82 | **66%** | **76%** | 91% | 0.61 |

All 5 final chunks came from the question's own datasheet(s) for 38% of questions with MMR and 70% with similarity. Reading: the embedding search finds the right chunk for nearly every single-document question, MMR then drops it for about one in ten, and a top 5 taken over the whole corpus rarely covers every datasheet a comparison needs.

**Strategy comparison (2026-12-02, all 82 questions reviewed).** `python -m evals.compare_retrieval` runs every method with every query variant in memory over the 310 chunks, scored with the baseline's rules. The selection labels were widened first to every chunk that states the deciding spec (the first labels named 1 or 2 chunks per datasheet, so correct picks counted as misses); with them, the live setting scores 68%. Query variants come from Gemini 3.5 Flash-Lite at temperature 0, made once and saved in `evals/query_variants.json` with their prompts. "q + X" keeps the question and adds X (Query2doc, Wang et al. 2023); keyword search repeats the question three times beside X. Each question is about 1.2 points, so gaps of 2 or 3 points are one or two questions.

| Method | Question | Rewrite | q + rewrite | HyDE | q + HyDE | Summary-style HyDE |
|---|---|---|---|---|---|---|
| MMR 0.5 (live) | 68% | 61% | 66% | 70% | 70% | 72% |
| Similarity | 78% | 78% | 79% | 79% | 80% | 71% |
| Keyword (BM25) | 79% | 77% | 82% | 79% | 79% | 77% |
| Hybrid (RRF of the two) | 87% | 83% | 87% | 88% | 88% | 82% |
| Hybrid, datasheets the question names | 88% | 82% | **90%** | 85% | 87% | 84% |
| Hybrid, datasheets the user chose | **90%** | 84% | **90%** | 88% | 88% | 87% |

What was wrong before, and what the runs show:
- **MMR at 0.5 is the weakest method.** Each datasheet has 29 to 77 chunks; pushing for variety swaps the answer chunk for a neighbour. Plain similarity is 10 points better.
- **A rewrite that replaces the question drifts.** Synonyms spread the query over several topics (tables with MMR fell from 73% to 45%). Keeping the question and adding the rewrite recovers it everywhere, as Query2doc reports. Query drift from rewriting is documented for dense retrieval (Kotte 2026, "Not All Queries Need Rewriting").
- **HyDE helps embedding search, not hybrid.** It adds 4 to 10 points to similarity and MMR, but 1 to hybrid, and it invents parts the question never named (an MCP3201 for AN699, an LMC555 for "a 555 timer") even when told not to.
- **Copying the summaries' form does not help.** The index embeds the vision model's summaries, and 212 of 310 start "This chunk details" (173 end with "Questions this chunk answers:"). A HyDE written in that form scored 5 to 8 points lower: the shared template, not the content, dominates its embedding. The same template sits in every stored vector, which may blur all embedding search; stripping it would mean re-embedding, so it is only a hypothesis.
- **Keyword search carries exact terms.** Part numbers, "soft-start" and other exact words are what "not stated" questions turn on; keyword search with all variants fused reaches 85% there, against 38% for embeddings alone.
- **Prompts were zero-shot and tuned on the same 82 questions they are scored on.** Query2doc uses a few examples; any further prompt tuning should take its examples from outside the golden set and be checked on questions it was not tuned on.

**Is the lead real?** `compare_retrieval.py` also reports each strategy against the live setting question by question, with a 95% bootstrap interval (the questions redrawn 10,000 times). Hybrid with the plain question beats the live setting by 19.5 points [9.8, 29.3], and with the datasheets the user chose by 22.0 [12.2, 32.9]: both intervals stay well above zero. Against hybrid on the plain question, every LLM variant (rewrite, HyDE, Query2doc, fusion) lands within noise (intervals from about -9 to +6 points). With `--held-out`, which leaves out the 6 questions the prompts were tried on while being written, the result is the same: hybrid +19.7 [9.2, 30.3] over the live setting, and no LLM variant ahead of it. The method holds without the questions it could have been tuned to, and on the reviewed set (`--reviewed-only`, all 82 approved on 2026-12-02) the numbers are unchanged.

**Recommendation.** Hybrid search (pgvector plus Postgres full-text, merged with RRF), restricted to the datasheets the user chose or, failing that, the ones whose part number the question names, and no MMR: about 88 to 90% against 68% today, with no LLM call per question. "q + rewrite" adds 2 points for one Gemini call (about a second, and 15 a minute on the free tier), so it waits until the model is paid or the call is made only when the first search looks weak. HyDE and rewrite-alone are not worth it here.

**Component selection is not a search problem.** No retrieval method gets every candidate datasheet's deciding chunk into 5 picks reliably (50% at best), and even when it does, comparing 1.5 A with 3 A is arithmetic, not text matching. A prototype, `evals/select_parts.py` (2026-12-02), does it in three steps:
1. at ingestion, Gemini reads each datasheet once and fills a spec card per variant (input and output range, current, headroom, efficiency with its conditions, temperature range), each value tagged with the chunk it came from;
2. per question, Gemini turns the requirement into constraints (Vin 12 V, Vout 5 V, 1 A, least heat);
3. plain code checks every card, says why each part fails, estimates heat (linear: (Vin - Vout) x I; switching: from the stated efficiency), ranks what passes, and fetches the cited chunks so the answer can show its evidence.

A value the card lacks is reported as unverified, never passed. Every card value is checked against the chunk it cites (`verify_card`): of 155 stated values, 154 are printed in their cited chunk and one elsewhere in the same datasheet, with none inferred or invented (the check matches the number, so it is lenient for one-digit values). A fixed-output regulator with no dropout figure gets its headroom from its least recommended input minus its output (TLV1117-33: 4.7 - 3.3 = 1.4 V), because the TLV1117's dropout table was garbled by text extraction. Variants are reported with their part number ("LM2596 5-V Version"), since datasheets often name them alone. It chooses the expected parts on all 6 selection questions, with a reason for every part it rejects.

Three lessons from getting there:
- **The source text was wrong.** The PDF extraction had misread the LM317's device comparison table ("M317", "LMS1 v" for LM317 legacy and new chip, and "40 to 125" for the LM317A's -40 to 125 °C), and the summary repeated it. Chunk 5 of `lm317` was corrected against the PDF's text layer in `json/lm317.json` and the `dev` database and re-embedded (2026-12-02, owner approved); `production` still holds the old text until it is copied.
- **Extraction wording matters.** Asking for variants "exactly as the datasheet prints them" made Gemini list every package and ordering code (LM2596S-5.0, LM2596SX-5.0, ...) with no output voltage. The prompt now defines a variant as a version with different electrical ratings.
- **Extraction varies between runs**, so cards are saved and rebuilt only when their datasheet text changes (`source_sha256`); two rebuilds from scratch with the final prompt gave the same choices. Building this properly means a spec table in Postgres filled at ingestion, so it belongs with uploads (Checkpoint 7), with its own evaluation: the right part chosen, and every claim traceable to a chunk.

**Answer baseline and the local judge (2026-12-02, reviewed questions).** `python -m evals.record_answers` ran all 82 questions through the live path (MMR search, Gemini 3.5 Flash-Lite, up to 3 figures), paced at 15 requests a minute, and saved each question's chunks, figures, answer, citations and token counts in `evals/results/`. About 6,200 input tokens and 15 seconds per answer.
- Key facts found in the answer (code check; LaTeX such as `$0.1\mu\text{F}$` and number words such as "six" are normalised first): text 76%, table 73%, figure 52%, selection 60%, 69% overall. Retrieval found the right chunk for 68%, so most misses start in retrieval.
- Citations: no invented labels in 82 answers. 172 figures were sent and 5 were cited, so figures cost tokens but rarely carry an answer.
- "Not stated" questions were declined correctly ("The provided documents do not state ...") without invented values.
- The answers use LaTeX for values; the site should render it or the prompt should ask for plain text.

`python -m evals.judge_answers` then scored every answer with `kaushik-harsh-99/Qwen3.5-2B-RAG-Decision` on this Mac (Apple GPU, about 17 seconds an answer, no API calls). Its scores were checked against what is known for each answer (AUC: 0.5 is chance, 1 is perfect ranking):

| Judge criterion | Separates answers with all key facts | Separates answers whose retrieval hit |
|---|---|---|
| answer_correctness | 0.60 | 0.74 |
| faithfulness | 0.57 | 0.72 |
| evidence_sufficiency | 0.68 | 0.84 |
| context_relevance | 0.70 | 0.82 |

It reads the evidence well and the answer poorly: correctness scores sit between 0.51 and 0.88 and barely follow the facts, citation accuracy is almost flat (0.38 to 0.54), and correct "not stated" refusals score lower on abstention (0.42) than other answers (0.50). It was trained on general question answering, not datasheets. Use it, for now, as a retrieval-quality signal; correctness stays with the key-fact check, and a judge for prose and refusals is still to choose.

**Reference-based grading with a local model (2026-12-02).** The golden set has an expected answer and key facts for every question, so the judge only has to say whether an answer agrees with them, which is far easier than scoring an answer with nothing to compare. `python -m evals.grade_answers` asks Qwen3.5-4B (4-bit, MLX, the model the local ingestion summaries already use, so nothing new is downloaded) to grade each recorded answer correct, partial or incorrect with a one-sentence reason; a "not stated" answer is correct only if it says so and invents no value. About 3 seconds an answer on this Mac, no API calls, and greedy decoding gives the same grade every run.

| Type | n | Correct | Partial | Incorrect |
|---|---|---|---|---|
| text | 27 | 20 | 1 | 6 |
| table | 22 | 11 | 1 | 10 |
| figure | 14 | 6 | 0 | 8 |
| not stated | 13 | 12 | 0 | 1 |
| selection | 6 | 1 | 1 | 4 |
| all | 82 | 50 (61%) | 3 | 29 |

Where the key-fact check is decisive (all facts found, or none: 55 answers), the grader agrees with it on 47 (85%). Reading the 8 disagreements against the references: the grader was right on 3 (an answer that gave the TO-263 value to the wrong package, a selection answer that declined to recommend while naming both parts, and a correct answer that skipped an example number), the fact check on 4 (the grader called correct answers wrong over a symbol name or extra detail), and 1 is a tie. Each catches mistakes the other misses: string matching cannot see a value attached to the wrong part or a non-answer, and the small model is sometimes too strict. So both run, and their disagreements are what a person reads. It is a much better correctness signal than the reference-free judge above (whose correctness scores separated right from wrong answers at an AUC of 0.60).

The live system answers 61% of the reviewed questions correctly by this grader; with retrieval finding the right chunk for 68%, most wrong answers start in retrieval, which is what hybrid search addresses.

**How to defend it:** "Every retrieval change (chunk size, embedding model, hybrid search, cache threshold) is a trade-off I can only claim with numbers, so I built the evaluation set before optimising. A database swap that should change nothing is checked by comparing results directly."

**Status:** Checkpoint 5. Retrieval scoring, its baseline and the owner's review of all 82 questions done (2026-12-02); answer scoring has a key-fact check and a local judge that tracks retrieval but not correctness, so a judge for prose and refusals is still to choose. Strategies compared on 2026-12-02 (`evals/compare_retrieval.py`, above); hybrid search with a document filter is the recommended next change, and component selection gets spec cards with Checkpoint 7.

## 15. Agent frameworks (LangGraph and others)

Out of scope for this phase. The current flow is a straight line (retrieve, then generate) and does not need a graph. LangGraph earns its place when there are loops and decisions: retrieve again if evidence is weak, call a calculator tool, ask a clarifying question, or check a schematic against several datasheets. When that time comes:

- the graph is compiled once in the FastAPI lifespan;
- it is invoked with `await graph.ainvoke(...)`;
- it is streamed with `graph.astream(...)` over SSE;
- its state is checkpointed in Postgres.

## Open decisions

1. Database host: decided 2026-11-22, Neon (section 10).
2. Summarizer for new uploads: research a hosted multimodal model, a local vision model, and multi-vector embeddings (section 3, Checkpoint 7).
3. Hosted Parse profile, `balanced` or `best`, measured on the evaluation set (section 1, Checkpoint 7).
4. Storage for uploaded PDFs and figure images: a volume or object storage (Checkpoint 7).
5. Metadata filtering by document type: which fields and how they are set (section 6).
