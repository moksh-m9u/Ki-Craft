# KiCraft frontend

KiCraft is the product UI for the electronics document library. The homepage explains the PCB research workflow. Ask streams answers and opens their sources in Evidence. The library lets you read stored chunks in document order.

## Run locally

From the repository root, start the FastAPI service with the project environment.

```bash
.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 8001
```

In a separate terminal, install the pinned frontend dependencies and run Next.js. Use Node.js 20.9 or later.

```bash
npm --prefix frontend ci
```

```bash
npm --prefix frontend run dev -- --hostname 127.0.0.1 --port 3000
```

Open [KiCraft](http://127.0.0.1:3000). In **Library**, open a datasheet and expand a chunk with figures or tables. In **Ask**, select a suggested question and send it. The Evidence pane populates when retrieval finishes. Citation buttons open the matching chunk or figure. On a narrow screen, the Evidence button switches between the two panes.

Asking a question needs a signed-in user. Put the Clerk application's two keys (Clerk dashboard, API keys) in `frontend/.env.local`: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`. `src/proxy.ts` runs Clerk on every request, and the `/api/rag` proxy forwards the session token to FastAPI, which checks it (`api/auth.py`); for local development the API can run with sign-in off by leaving `CLERK_ISSUER` unset.

Set `API_BASE_URL` in `frontend/.env.local` to use another FastAPI origin. It defaults to `http://127.0.0.1:8001`. The browser uses the Next.js origin for streams, provider lists, and figures. A datasheet's PDF (`/api/rag/v1/documents/{id}/pdf`) is the one exception: the proxy passes on the API's redirect to a short-lived storage link, so the PDF itself comes straight from the bucket, never through the site. The backend's own environment continues to supply its database and default model credentials.

The percentage beside the composer measures the question limit (2,000 characters signed in, 500 as a guest). The header shows what is left to ask today (`GET /v1/allowance`): a member's share of the daily budget, or a guest's free questions. Token counts are never shown or sent to the browser. Visitors who are not signed in may ask 2 questions; the proxy names their browser with a random `kc_guest` cookie (`lib/rag/guest.ts`), and after that Clerk's sign-in opens. Each question searches the library independently. The conversation and custom model key live in the open workspace.

## Follow the code

```text
Start: src/app/ask/page.tsx                         loads the Ask route
  -> features/ask/ask-workspace.tsx                lays out the composer, chat and Citations
  -> features/ask/chat/use-conversation.ts         keeps independent state for each question
  -> lib/rag/client.ts                             sends QueryRequest and reads QueryEvent
  -> app/api/rag/[...path]/route.ts                  relays the response from FastAPI
  -> lib/rag/sse.ts                                reads one event at a time from the bytes
  -> features/ask/layout/citations-panel.tsx       follows C and IMG labels to their sources
  -> features/evidence/chunk-content.tsx           draws the original text, figures and tables
Data: QueryRequest -> retrieval / token / done events -> turn state -> chat and citations
Try: open browser Network and watch the /query/stream EventStream as the Citations pane fills.
```

Next.js uses files under `src/app/` to map URLs to routes. React keeps the browser's interface in sync with the question and result state. The route handler uses the Web `Request`, `Response`, and `ReadableStream` APIs so the browser can read each event as FastAPI sends it. The [project glossary](../docs/GLOSSARY.md) defines the Next.js and streaming terms used here.

The `retrieval` event contains `chunks`, ordered by relevance; each carries its `label` (`C1` is position 1), which the site reads instead of building. The `done` event provides validated citation labels and the figures sent to the model. `IMG1` identifies a prompt image by label. `FigureCard` opens its original file through the API's stable record ID and zero-based figure position. `DatasheetTable` rebuilds text and cell spans from extracted HTML. The answer renderer handles common Markdown blocks, basic inline LaTeX equations, and clickable citation labels.

For browsing, start in `src/app/(site)/library/page.tsx`. The server reads `GET /v1/documents` through `lib/rag/server.ts` and renders the document cards into HTML. Each card opens the document's original PDF through `GET /v1/documents/{id}/pdf` (`lib/rag/paths.ts:documentPdfSrc`), and the old `/library/{id}` address redirects there. The Next.js frontend communicates with FastAPI over HTTP.

For the homepage, start in `src/app/(site)/page.tsx`. `features/home/board/board-inspector.tsx` loads the board asset and WebGL renderer near the viewport; the renderer is the rest of that `board/` folder. `board-motion.ts` converts scrolling and pointer input to rotation, component lift and copper lighting. The read-only poster also renders with HTML. The board asset, `public/kicraft/board-data.json`, is generated by `tools/build_board_assets.py` from pinned Adafruit Eagle and KiCad sources; run it only to regenerate that file. [Board model credits](public/kicraft/board-credits.md)

## Deployment

The frontend runs on Vercel as the `kicraft` project at [kicraft.vercel.app](https://kicraft.vercel.app). `vercel.json` pins the Next.js framework preset; without it a project created from the CLI builds but serves every route as 404. Two production environment variables are set in Vercel: `API_BASE_URL=https://kicraft.onrender.com` (the FastAPI service on Render, read only on the server, so the browser never calls Render directly and no CORS setting is needed) `SITE_URL=https://kicraft.vercel.app`, the production Clerk instance's `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`, and `RAG_PROXY_SECRET`, the same value as on Render, so the proxy can name each visitor's IP address for the API's retrieval limit. Deploy from this folder:

```bash
vercel deploy --prod
```

The Render free plan sleeps after idle time, so the first library page or question after a pause can wait for the API to wake.

The homepage reuses datasheet figures from the existing KiCraft prototype and a [real PCB photograph by Lenharth Systems](https://isorepublic.com/photo/circuit-board-computer-chip/).

## Search and production build

The homepage is prerendered and the library is rendered on the server, with page titles and descriptions in the HTML. The workspace and paginated document chunks send `noindex, follow`. Set `SITE_URL` to the deployed public origin in the production build environment to enable canonical URLs, social cards and the sitemap. Use the same environment for the Next.js runtime. [Next.js metadata](https://nextjs.org/docs/app/getting-started/metadata-and-og-images) · [Google Search indexing controls](https://developers.google.com/search/docs/crawling-indexing/block-indexing)

```bash
npm --prefix frontend run typecheck
```

```bash
npm --prefix frontend run build
```

```bash
npm --prefix frontend run start -- --hostname 127.0.0.1 --port 3000
```

Verify the homepage, library, and evidence flow in the production server. With `SITE_URL` set, `/sitemap.xml` lists the homepage and library and `/robots.txt` points to the sitemap.
