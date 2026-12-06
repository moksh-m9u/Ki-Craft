# Multimodal RAG — API Guide for Frontend Developers

This guide explains how to talk to the Multimodal RAG backend so you can build a
chat UI, a search box, or a document viewer on top of it — without knowing
anything about the ML pipeline underneath.

The backend is a **FastAPI** service. It answers questions by searching a
vector database of PDFs (datasheets like the LM317 / LM2596) and generating an
answer with a multimodal LLM. Responses include the answer text **plus** the
supporting evidence: the exact document chunks, their tables, and their figures.

- Interactive docs: `GET /docs` (Swagger UI) — try every endpoint in the browser.
- Base URL: `http://localhost:8001` locally. In production, use the deployed URL
  (e.g. `https://your-app.onrender.com`). Everything below is relative to it.
- Versioning: every endpoint is under `/v1` except `/` and `/health`, which stay
  unversioned so uptime probes keep a fixed URL. A breaking change would go to
  `/v2` while `/v1` keeps working. The old unprefixed paths (`/query`,
  `/retrieve`, ...) were removed on 2026-11-15 and return 404.

---

## 1. The endpoints at a glance

| Endpoint | Method | Purpose | Returns |
|---|---|---|---|
| `/` | GET | Index / endpoint list | `{name, version, endpoints}` |
| `/health` | GET | Is the service up? | `{status: "ok", database: "connected"}`, or **503** when the database cannot be reached |
| `/v1/retrieve` | POST | Get evidence **without** an answer | `RetrieveResponse` |
| `/v1/query` | POST | Get evidence **and** a full answer | `QueryResponse` |
| `/v1/query/stream` | POST | Same body as `/v1/query`, with a streamed answer | Server-Sent Events |
| `/v1/images/{record_id}/{position}` | GET | Fetch one figure as an image (stable URL) | raw JPEG bytes |
| `/v1/providers` | GET | The providers and models the `llm` object accepts | `ProviderList` |
| `/v1/allowance` | GET | What the caller has left to ask today, and the largest question they may send | `{kind, percent_left, questions_left, resets_at, max_question_chars, max_top_k, max_images}` |
| `/v1/documents` | GET | List the indexed documents | `DocumentList` |
| `/v1/chats` | GET | The caller's saved chats, most recently used first | `ChatList` |
| `/v1/chats/{chat_id}` | GET | One saved chat with its questions, chunks and answers | `ChatPayload` |
| `/v1/chats/{chat_id}/turns/{position}` | PUT | Save a question that has ended; creates the chat when the id is new | 204, no body |
| `/v1/chats/{chat_id}` | DELETE | Delete a saved chat and its questions | 204, no body |
| `/v1/documents/{document_id}/chunks` | GET | One page of a document's chunks, in reading order | `ChunkPage` |
| `/v1/documents/{document_id}/pdf` | GET | Redirect (302) to the document's original PDF, to draw `regions` on its pages | a signed storage link |
| `/docs` | GET | Swagger UI (try-it-out docs) | HTML |

There are only **three shapes** you need to understand:

1. **Request** — `{"query": "...", "top_k": 5}` (`top_k` optional). The two query endpoints also take an optional `max_images` and an optional `llm` object to pick the model.
2. **`RetrieveResponse`** — the chunks + everything they contain.
3. **`QueryResponse`** — the same, plus `answer`, `figures` and `citations`. Token counts, the model and the cost are not returned: they would show how large the prompt is. The server records them in its LangSmith trace.

### Errors

A failure is a real HTTP error status, never a 200 with an apology in the
answer. Every error body has the same shape: `{"detail": "...", "code": "..."}`.
`detail` is written for people and may be reworded; `code` is for programs and
does not change, so branch on `code`, never on the wording.

| Status | Meaning | `code` | Example `detail` |
|---|---|---|---|
| `401` | The query routes got an invalid session token, or none from a caller the site's proxy did not vouch for, or a guest has used their free questions (2 per browser, 10 per network a day). `detail` is written for the visitor | `sign_in_required` | `"Sign in to ask a question."`, `"You have asked your 2 free questions. Sign in to keep asking."` |
| `409` | Saving the first question of a new chat when the caller already keeps 100 chats. Delete one first | `chat_limit_reached` | `"You can keep 100 chats. Delete one to start another."` |
| `422` | The body is invalid (FastAPI's own check, `detail` is a list of `{type, loc, msg}`; the rejected value is never echoed, so an `llm.api_key` cannot come back in it), or `llm` named a provider or model that is not in the catalogue, or a question without `llm` asked for more than the server's model answers with (`top_k` above 10, `max_images` 0 or above 5) | `invalid_request`, `unknown_model`, `request_too_large` | `"Model gpt-9 not found for provider openai"`, `"top_k can be at most 10 with the server's model; use your own API key for more."` |
| `429` | A burst limit (a few questions or retrievals at once) or a member's daily answer budget. `Retry-After` gives the seconds to wait; the budget resets at 00:00 UTC | `rate_limited`, `daily_budget_spent` | `"Too many questions in a short time. Try again in 7 seconds."`, `"You have used today's answers. They come back at 00:00 UTC, or ask with your own API key in Settings."` |
| `500` | Unexpected server error; the real message is only in the server log | `internal_error` | `"Internal server error"` |
| `502` | The model provider failed, or it returned no answer text. The provider's own message stays in the server log; `detail` names only the kind of failure: rate limit or quota (429), rejected key, unavailable (503), timeout, or other | `provider_rate_limited`, `provider_key_rejected`, `provider_unavailable`, `provider_timeout`, `output_budget_spent`, `empty_answer`, `provider_failed` | `"The model provider refused the request: rate limit or quota exceeded (429)."`, `"The model provider rejected the API key."`, or `"The model used its whole output budget (512 tokens, reasoning included) before writing any answer text. Raise max_tokens and try again."` |
| `503` | The database could not be reached, at startup or during the request (the network went away, Neon closed the connection). The reason, which can name the database host, stays in the server log. Safe to retry | `database_unavailable` (also `sign_in_unavailable` when Clerk's keys cannot be read) | `"Database unavailable; try again shortly."` |

An unknown document, figure, chat or path is `404` with `code: "not_found"`
(another caller's chat answers the same as a missing one); the PDF
route on a server without storage settings is `503` with `code: "unavailable"`.

**Who may ask.** A signed-in member (Clerk session token in `Authorization:
Bearer`) spends a daily budget of model tokens on the server's model; with their
own key in `llm` they spend none. Without a token, a guest vouched for by the
site's `/api/rag` proxy may ask 2 questions per browser and 10 per network a
day, each at most 500 characters with up to 5 chunks and 3 figures, and never
with their own key. `GET /v1/allowance` reports what is left: `member` with
`percent_left` and `resets_at`, `guest` with `questions_left`, or `unlimited`.
Every caller also gets `max_question_chars`, `max_top_k` and `max_images`, the
largest question they may send with the server's model, so a client can set its
limits from the API instead of copying them. Token counts are never sent.

`/health` returns 503 with its usual body (`status: "error"` plus `detail`),
so an uptime probe can rely on the status code alone.

---

## 2. The request

`/v1/retrieve`, `/v1/query`, and `/v1/query/stream` accept the fields below.
Both query endpoints also accept an optional `llm` object.

```json
{
  "query": "Tell me about the pin configuration of the LM317.",
  "top_k": 5,
  "max_images": 3
}
```

| Field | Type | Rules | Meaning |
|---|---|---|---|
| `query` | string | 1–2000 chars | The question you want answered |
| `top_k` | integer | 1–30, default 5; at most 10 without `llm` | How many document chunks to fetch. Every fetched chunk's text and tables go to the model, so more chunks = more evidence, but a longer prompt. |
| `max_images` | integer | 0–50, default 3; 1–5 without `llm` | Query endpoints only. Most figures sent to the model, taken in chunk order. 0 sends every image. Images cost far more tokens than text. A text-only model (`supports_vision` false in `config/providers.py`) is sent none, whatever this says. |

Start with the defaults; raise `top_k` if answers miss context, and raise
`max_images` (or set 0) for questions about graphs and diagrams.
`/v1/retrieve` never calls a model, so it takes only `query` and `top_k`.

### Choosing the model (`llm`)

Leave `llm` out and the server's default model (Gemini 3.5 Flash-Lite) answers
with the server's own key. Send it to answer with another catalogued model and
**your own** key:

```json
{
  "query": "Tell me about the pin configuration of the LM2596.",
  "top_k": 5,
  "max_images": 3,
  "llm": {
    "provider": "groq",
    "model": "openai/gpt-oss-120b",
    "api_key": "YOUR_GROQ_API_KEY",
    "temperature": 0.0,
    "max_tokens": 2048
  }
}
```

| Field | Type | Rules | Meaning |
|---|---|---|---|
| `provider` | string | required | `gemini`, `groq`, `huggingface` or `openai` |
| `model` | string | required | A model id listed for that provider in `config/providers.py`; anything else is a 422 |
| `api_key` | string | required, non-empty | Your key for that provider. Used for this request only: never stored, logged, traced or echoed back. There is no fallback to a server key |
| `temperature` | number | 0–2, default 0 | Not sent to models that reject or ignore it (Gemini 3.5 Flash-Lite and 3.6 Flash, OpenAI o-series and GPT-5.4) |
| `max_tokens` | integer | 1–8192, optional | Output budget, reasoning included. Left out, the catalogue default applies: 2048 for models that reason by default, 512 otherwise |

`GET /v1/providers` returns this catalogue, so a model picker never offers a
model the server would reject:

```json
{
  "items": [
    {
      "id": "gemini",
      "display_name": "Google Gemini",
      "models": [
        {
          "id": "gemini-3.5-flash-lite",
          "display_name": "Gemini 3.5 Flash-Lite",
          "supports_vision": true,
          "accepts_temperature": false,
          "default_max_tokens": 512,
          "input_price_per_1m": 0.3,
          "output_price_per_1m": 2.5
        }
      ]
    }
  ],
  "total": 4
}
```

`/docs` has request examples for Gemini, Groq GPT-OSS, OpenAI GPT-4o mini and
the Hugging Face router on both query endpoints.

---

## 3. The response — what comes back

This is what `POST /v1/query` returns (identical top-level shape for `/v1/retrieve`,
minus `answer`, `figures` and `citations`):

```jsonc
{
  "query": "Tell me about the pin configuration of the LM317.",
  "num_chunks": 2,                 // how many chunks were retrieved
  "answer": "The LM317 is an adjustable linear voltage regulator...",  // /v1/query only
  "figures": [                     // /v1/query only: the figures the model saw
    {"label": "IMG1", "url": "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0",
     "chunk_id": 1, "source": "lm317"}
  ],
  "citations": {                   // /v1/query only: what the answer cites, checked
    "chunks": [1, 2], "figures": ["IMG1"], "unknown": [],
    "not_stated": false            // the answer says the documents do not state it
  },
  "chunks": [
    {
      "chunk_id": 1,               // 1-based position within this response
      "label": "C1",               // how the answer cites this chunk
      "record_id": "004ca22b-a528-444e-9c0e-27c8b5858ff5", // stable id in the store
      "enhanced_content": "**SEARCHABLE DESCRIPTION: LM317 Voltage Regulator...", // markdown
      "raw_text": "Pin 1 (ADJ): adjustment pin...", // plain OCR text
      "tables_html": ["<table><tr><th>Pin</th><th>Name</th>...</table>"],
      "image_urls": ["/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0",
                     "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/1"],
      "regions": [{"page": 3, "x0": 0.0914, "y0": 0.0965, "x1": 0.3487, "y1": 0.1113, "kind": "Title"}],
      "source": "lm317"
    }
  ]
}
```

### What each chunk field means for your UI

| Field | Type | How to render it |
|---|---|---|
| `label` | string | Retrieved chunks only: the label the answer cites the chunk by (`C1`, `C2`, ...). Match `[C1]` in the answer against it rather than building labels from `chunk_id`. |
| `enhanced_content` | string | The chunk's summary, written by a vision model at ingestion and embedded for search; Markdown. The code calls it the summary; the field keeps its older name so clients do not break. |
| `raw_text` | string | Plain OCR text from the PDF. Use for a "raw source" toggle. |
| `tables_html` | string[] | Each entry is a full `<table>...</table>` HTML string. Inject as HTML (sanitise first) or parse into your own table component. |
| `record_id` | string | The chunk's id in the database. Stable, and part of its image URLs. |
| `image_urls` | string[] | Relative HTTP path of each figure. **Prefix with the base URL** (see §5). |
| `regions` | object[] | Where the chunk sits in its PDF, one box per element: `page` (from 1), `x0`, `y0`, `x1`, `y1` as fractions of the page's width and height from its top-left corner, and `kind` (`Title`, `Table`, `Image`, ...). Multiply by the size you draw the page at to place a highlight. A chunk can span two pages; the list is empty when the position is unknown. |
| `source` | string | Name of the source document. |

### The figures the model saw

`chunks[].image_urls` lists every figure of every retrieved chunk. `figures`
lists only the ones sent to the model, in prompt order, capped by `max_images`
(empty for a text-only model). The prompt labels each one, and the answer
cites it in square brackets, so `[IMG1]` in `answer` means the entry whose
`label` is `IMG1`. `chunk_id` points to its chunk in `chunks`, and `url` is the
same URL that chunk lists in `image_urls`.

The answer also cites chunks: `[C2]` means the chunk whose `chunk_id` is 2.
The image labels are the server's own numbering, not the datasheet's: a
datasheet's "Figure 3" is not `IMG3`. When the answer names a datasheet
figure it adds the image label only when that image is the figure, as in
"Figure 3 [IMG1]".

### What the answer cites (`citations`)

The model is asked to cite, but nothing forces it to cite correctly. After the
answer is written the server reads it for `[C1]` and `[IMG1]` labels (several
may share one bracket, as `[C1, IMG2]`) and checks each against what the
prompt held:

| Field | Type | Meaning |
|---|---|---|
| `chunks` | integer[] | `chunk_id` of each cited chunk, in the order the answer first cites it |
| `figures` | string[] | `label` of each cited entry in `figures`, in first-cited order |
| `unknown` | string[] | Cited labels that match nothing sent, such as `IMG4` when three figures were sent; show a warning |

Show the cited figures first: order `figures` by their position in
`citations.figures`, then the rest. Other bracketed text (`[1]`, a Markdown
link) is not a citation and is ignored.

| Field | Type | Meaning |
|---|---|---|
| `label` | string | `IMG1`, `IMG2`, ... as the prompt names it |
| `url` | string | Relative URL of the figure; prefix with the base URL |
| `chunk_id` | integer | The `chunk_id` of its chunk in this response |
| `source` | string | Source document of the figure |

### Getting the figures

Responses carry no image bytes. Each figure is an HTTP URL in `image_urls`,
e.g. `/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/1`. Fetch it with
`GET {base}` plus that path and you get **raw JPEG bytes**
(`Content-Type: image/jpeg`). Use it directly in `<img src>`:

```js
`<img src="${base}${chunk.image_urls[i]}">`
```

The URL is stable and cacheable for a day (`Cache-Control: public,
max-age=86400`), so the JSON stays small and the browser fetches each figure
once.

---

### Browsing the stored documents

Two read-only endpoints show what is indexed, with no search and no model call.

`GET /v1/documents` lists every document:

```json
{
  "items": [
    {"id": "lm317", "chunk_count": 51, "image_count": 49, "table_count": 20,
     "name": "LM317", "maker": "Texas Instruments", "literature": "SLVS044Z"}
  ],
  "total": 6
}
```

`id` is the name to use in URLs; `name`, `maker` and `literature` (the maker's
literature number of the ingested revision) are what to show people, and are
`null` for a document ingested without them.

`GET /v1/documents/{document_id}/chunks?offset=0&limit=50` returns a document's
chunks in reading order, one page at a time:

```json
{
  "items": [
    {
      "record_id": "004ca22b-a528-444e-9c0e-27c8b5858ff5",
      "chunk_id": 1,
      "source": "lm317",
      "enhanced_content": "The LM317 is an adjustable ...",
      "raw_text": "LM317 3-Terminal Adjustable Regulator ...",
      "tables_html": [],
      "image_urls": ["/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0"],
      "regions": [{"page": 1, "x0": 0.0914, "y0": 0.0712, "x1": 0.5163, "y1": 0.0961, "kind": "Title"}]
    }
  ],
  "total": 51,
  "offset": 0,
  "limit": 50
}
```

| Parameter | Rules | Meaning |
|---|---|---|
| `document_id` | path | A document's `id`, as `/v1/documents` lists it; an unknown one is a **404** |
| `offset` | integer, 0 or more, default 0 | Chunks to skip from the start of the document. Past the end gives an empty `items`, not an error |
| `limit` | integer, 1 to 200, default 50 | Most chunks to return; anything else is a **422** |

Here `chunk_id` is the chunk's position in its document, counting from 1. In
query responses `chunk_id` is the chunk's position in that response instead.
To read a whole document, request pages until you have `total` chunks:

```js
let chunks = [];
do {
  const r = await fetch(`${base}/v1/documents/lm317/chunks?offset=${chunks.length}&limit=200`);
  const page = await r.json();
  chunks = chunks.concat(page.items);
  if (page.items.length === 0) break;
} while (chunks.length < page.total);
```

### The original PDF

`GET /v1/documents/{document_id}/pdf` answers **302** with a `Location` that
is a signed link to the unmodified PDF the document was ingested from, in
object storage. The link works for 15 minutes; after that, ask this route
again. Follow it to get the PDF as `application/pdf` with
`Content-Disposition: inline`, then open it at a chunk's `regions[].page` and
draw each box over it: multiply `x0`, `x1` by the drawn page's width and `y0`,
`y1` by its height. Storage answers `Range: bytes=...` with **206** and only
those bytes, which lets pdf.js load just the pages it shows, and allows the
site's origins (`https://kicraft.vercel.app`, `http://localhost:3000` and
`3001`) to read it from the browser. The redirect is sent with
`Cache-Control: no-store`, since the link expires. An unknown document is a
**404**; a server without storage settings answers **503**. The PDFs belong to
their publishers (see `data/README.md`), so show the publisher next to the
document.

### Saved chats

The site keeps each visitor's chats in Postgres so they survive a reload and
can be reopened on another device. A chat is **history, not memory**: the query
routes never read it, and every question is still answered on its own.

**Whose chats.** The chat routes take the same `Authorization: Bearer` token as
the query routes; a member's chats belong to their Clerk user id. Without a
token, a guest vouched for by the site's proxy keeps chats under that browser's
id, so they last until the cookie is cleared and do not move to an account
after sign-in. Anyone else gets **401** (`"Sign in to keep your chats."`). With
sign-in off (local development) every caller shares one owner.

**Saving.** The client picks a new chat's id (a random UUID) and saves each
question once it has ended, with
`PUT /v1/chats/{chat_id}/turns/{position}` and this body:

```json
{
  "question": "What is the LM317 dropout voltage?",
  "mode": "answer",
  "stage": "complete",
  "text": "About 2 V [C1].",
  "retrieval": { "query": "...", "num_chunks": 5, "chunks": [ ... ] },
  "answer": { "answer": "...", "figures": [ ... ], "citations": { ... } },
  "error": null,
  "seconds": 3.2
}
```

- `retrieval` is the `RetrieveResponse` (`/v1/retrieve`, or the stream's
  `retrieval` event) and `answer` the stream's `done` event, exactly as
  received, so a reopened chat shows the same chunks, citations and figures
  even after its documents are ingested again. Either may be `null` when the
  question ended before it arrived.
- `stage` is `complete`, `stopped` or `error`; a question still being answered
  is refused with **422**. `error` is `{status, code, message}` for a failed one.
- `position` counts from 0. The first save creates the chat, titled by its
  question. Saving a position again replaces it, which is how "Ask again" works.
- Limits: 100 chats per caller (**409** `chat_limit_reached` for one more), 100
  questions per chat (positions 0 to 99), 512 KB per body (**422**
  `request_too_large`), and a burst limit on saves (**429**), counted per
  member or, for guests, per network.

**Reading.** `GET /v1/chats` returns `{items: [{id, title, updated_at}], total}`,
most recently used first. `GET /v1/chats/{chat_id}` returns the same fields plus
`turns`, each the saved body with its `position`, in order.
`DELETE /v1/chats/{chat_id}` removes the chat and its questions for good.
Another caller's chat answers **404** on all three, as if it did not exist.

---

## 4. Streaming the answer (`/v1/query/stream`)

`POST /v1/query/stream` takes the same JSON body as `POST /v1/query`. The
response uses **[Server-Sent Events](GLOSSARY.md#api-and-serving)**
(`Content-Type: text/event-stream`). The chunks are sent as soon as they are
found, before the model is called, so you can show the evidence while the
model is still working (that can take tens of seconds).

| Event | `data` payload | When |
|---|---|---|
| `retrieval` | a full `RetrieveResponse` (the chunks) | first, as soon as retrieval finishes |
| `token` | `{"delta": "The "}` | many times, one fragment of the answer each |
| `done` | `{"answer": "...", "num_chunks": 2, "figures": [...], "citations": {...}}` | after the last token; `figures` and `citations` as in `/v1/query` |
| `error` | `{"status": 502, "code": "provider_rate_limited", "message": "..."}` | replaces `done` if the provider fails, before or after the first `token`; `code` is one of the 502 codes above. Unexpected server errors carry `status: 500` and `code: "internal_error"` |

```bash
curl -N http://localhost:8001/v1/query/stream \
  -H 'Content-Type: application/json' \
  -d '{"query": "Tell me about the pin configuration of the LM317.", "top_k": 5}'
```

In a browser, use `fetch` with `method: "POST"`. Check the HTTP status before
reading `response.body`. Decode the body as text and buffer partial frames
until the blank line that ends each event. Append each `token` event's
`delta` to the displayed answer and use `done.answer` as the final text.

An invalid `llm` returns HTTP `422` and an unavailable store HTTP `503`,
before the stream opens. Every model failure comes after the `retrieval`
event, when the HTTP status is already `200`, so it arrives as an `error`
event carrying the failure status (`502` for the provider). If you need a
provider failure as a real HTTP `502`, use `POST /v1/query`.

---

## 5. Working example (plain JS)

```js
const BASE = "http://localhost:8001"; // or your deployed URL

async function ask(query, top_k = 5) {
  const res = await fetch(`${BASE}/v1/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, top_k }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function absolutize(url) {
  return url.startsWith("/") ? `${BASE}${url}` : url;
}

const data = await ask("Tell me about the pin configuration of the LM317.");
console.log(data.answer);                       // the generated answer
for (const chunk of data.chunks) {
  console.log(chunk.enhanced_content);          // markdown evidence
  console.log(chunk.tables_html);               // HTML table strings
  chunk.image_urls.forEach((u) => console.log(absolutize(u))); // absolute <img> URLs
}
```

**Always call `absolutize` on `image_urls`** — they are returned as relative
paths (`/v1/images/...`) and must be prefixed with the base URL before a browser
can load them.

---

## 6. Dependencies & gotchas (read this)

- **Image URLs are stable.** Every chunk's `image_urls` is
  `/v1/images/{record_id}/{position}`: the chunk's id in the database (also
  returned as the chunk's `record_id`) and the figure's 0-based position
  **within that chunk**. The same figure has the same URL in every response,
  after a restart and on any server, so you can store it or cache it. Take each
  chunk's `image_urls` as-is rather than building URLs yourself.

- **The URL names a record, not a file.** The server reads the file path from
  the store; a `record_id` that is not a UUID or a negative `position` is a
  `422`, and an unknown record or position is a `404`.

- **Handle image load errors.** Show a broken-image fallback on a `404`.

- **`raw_text` and `enhanced_content` are different.** `raw_text` is the
  source wording as the parser read it; show this to people. `enhanced_content`
  is the model-written summary that search embeds; the site does not display
  it.

- **`tables_html` is raw HTML.** The strings come straight from the PDF
  parser. If you inject them with `innerHTML`, sanitise them first.

- **Streaming and the chunks arrive separately.** In `/v1/query/stream`, the
  `retrieval` event contains the chunks; the answer tokens follow. If you want
  both in one place, combine the `retrieval` event's data with the `done`
  event's `answer`.

---

## 7. Prerequisites before you point a browser at this

- **No CORS:** the API sends no CORS headers, so a page on another origin
  cannot call it from the browser. Call it from your own server instead, as the
  Next.js site does through its `/api/rag` proxy; that also keeps the API's
  address and any `llm.api_key` handling off the browser's network tab.
  Non-browser clients (curl, scripts, servers) are unaffected.

- **Health check:** call `GET /health` first. The database (Neon) sleeps when
  idle and the free API host sleeps too, so the first request can take a while.

---

## 8. Choosing an endpoint

| You want… | Use |
|---|---|
| A ready-to-display answer + evidence | `POST /v1/query` |
| Evidence only (build your own answer elsewhere) | `POST /v1/retrieve` |
| A typewriter/streaming answer effect | `POST /v1/query/stream` |
| The figures of a response | `image_urls` → `GET /v1/images/...` |
| The figures an answer cites (`[IMG1]`) | `figures` → match `label` |
| The chunks an answer cites (`[C2]`) | `chunks` → match `chunk_id` |
| The providers and models for a model picker | `GET /v1/providers` |
| What is indexed, and every chunk of one document | `GET /v1/documents` → `GET /v1/documents/{id}/chunks` |
| A cited chunk on its PDF page | `regions` of the chunk → `GET /v1/documents/{id}/pdf` |
| Just a health/probe check | `GET /health` |
