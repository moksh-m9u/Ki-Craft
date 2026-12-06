/**
 * Same-origin relay for query streams, original datasheet figures, the
 * redirect to a datasheet's PDF, and the visitor's saved chats.
 *
 * A question, and the allowance check beside the question box, carry who is
 * asking. A signed-in member's Clerk session token goes as
 * ``Authorization: Bearer``; FastAPI checks it (``api/auth.py``) and counts the
 * answer against the daily budget. The token stays on the server side: the
 * browser sends only its Clerk cookie to this site. A visitor who is not
 * signed in is a guest, named by a random id in a cookie (``lib/rag/guest.ts``),
 * and may ask a few questions before signing in. The saved-chat routes carry
 * the same identity, so each visitor reads and writes only their own chats.
 *
 * Every request reaches the API from Vercel's servers, so the API cannot see
 * who sent it. The relay names the visitor's IP address in ``X-Visitor-IP``
 * and a guest's id in ``X-Guest-Id``, with ``RAG_PROXY_SECRET`` in
 * ``X-Proxy-Secret`` so the API can believe them (``api/visitor.py``).
 */

import { auth } from "@clerk/nextjs/server";
import { guestCookie, guestId } from "@/lib/rag/guest";
import { RagError } from "@/lib/rag/http";
import { isChatPath, isDocumentPdf, proxyPath, ragPaths } from "@/lib/rag/paths";
import { fetchRag } from "@/lib/rag/server";

type Context = { params: Promise<{ path: string[] }> };

type Kind = "pdf" | "figure" | "stream" | "json";

const IMAGE_TYPE = /^image\/(?:jpeg|png|gif|webp|bmp|tiff|avif)(?:;|$)/i;

/** Name the kind of response the path produces, which picks the upstream headers and the handler. */
function kindOf(path: string): Kind {
  if (isDocumentPdf(path)) return "pdf";
  if (path.startsWith("/v1/images/")) return "figure";
  if (path === ragPaths.stream) return "stream";
  return "json";
}

/** Whether a request of this method carries a JSON body to relay: a question (POST) or a saved chat question (PUT). */
function hasBody(method: string): boolean {
  return method === "POST" || method === "PUT";
}

/** A 502 for an upstream answer of the wrong type; the body is dropped so the connection is freed. */
async function unexpected(upstream: Response, detail: string): Promise<Response> {
  await upstream.body?.cancel();
  return Response.json({ detail }, { status: 502 });
}

/**
 * Build the headers for the API call and, for a new guest, the id to set as a cookie.
 *
 * Args:
 *   request: The browser's request.
 *   path: The API path being relayed.
 *   kind: What kind of response the path produces.
 */
async function upstreamHeaders(
  request: Request,
  path: string,
  kind: Kind,
): Promise<{ headers: Headers; newGuest: string | null }> {
  const sendsBody = hasBody(request.method);
  // Routes whose answer depends on who is asking.
  const asks = kind === "stream" || path === ragPaths.allowance || isChatPath(path);
  const headers = new Headers();
  let newGuest: string | null = null;
  if (asks) {
    // A short-lived token (about a minute), fetched for this request only; without one the visitor is a guest.
    const token = await (await auth()).getToken();
    if (token) {
      headers.set("authorization", `Bearer ${token}`);
    } else {
      const guest = guestId(request);
      headers.set("x-guest-id", guest.id);
      if (guest.isNew) newGuest = guest.id;
    }
  }
  const secret = process.env.RAG_PROXY_SECRET;
  // Vercel sets X-Forwarded-For to the visitor's address itself, so the first entry is theirs.
  const visitor = request.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (secret && visitor && (sendsBody || asks)) {
    headers.set("x-visitor-ip", visitor);
    headers.set("x-proxy-secret", secret);
  }
  headers.set("accept", kind === "figure" ? "image/*" : kind === "stream" ? "text/event-stream" : "application/json");
  if (sendsBody) headers.set("content-type", "application/json");
  if (kind === "figure") {
    for (const key of ["if-none-match", "if-modified-since"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
  }
  return { headers, newGuest };
}

/** The response headers every relayed answer carries: no caching, no sniffing, the type, retry-after, a new guest cookie. */
function baseHeaders(upstream: Response, newGuest: string | null): Headers {
  const output = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
  });
  const type = upstream.headers.get("content-type");
  if (type) output.set("Content-Type", type);
  // How long to wait after a 429.
  const retryAfter = upstream.headers.get("retry-after");
  if (retryAfter) output.set("retry-after", retryAfter);
  if (newGuest) output.append("set-cookie", guestCookie(newGuest));
  return output;
}

/** Pass a JSON answer (or an error body, whatever the route) through; anything else from the API is a 502. */
async function jsonResponse(upstream: Response, newGuest: string | null): Promise<Response> {
  // A saved or deleted chat answers 204 with no body.
  if (upstream.status === 204) return new Response(null, { status: 204, headers: baseHeaders(upstream, newGuest) });
  const type = upstream.headers.get("content-type") || "";
  if (!type.startsWith("application/json")) return unexpected(upstream, "Unexpected response from the RAG API.");
  return new Response(upstream.body, { status: upstream.status, headers: baseHeaders(upstream, newGuest) });
}

/** Pass the answer stream through unbuffered; a failure before the stream starts is JSON. */
async function streamResponse(upstream: Response, newGuest: string | null): Promise<Response> {
  const type = upstream.headers.get("content-type") || "";
  const expected = upstream.ok ? "text/event-stream" : "application/json";
  if (!type.startsWith(expected)) return unexpected(upstream, "Unexpected response from the RAG API.");
  const output = baseHeaders(upstream, newGuest);
  output.set("X-Accel-Buffering", "no");
  return new Response(upstream.body, { status: upstream.status, headers: output });
}

/** Pass a figure image through with its cache headers; a figure's error is JSON like any other. */
async function figureResponse(upstream: Response, newGuest: string | null): Promise<Response> {
  if (!upstream.ok && upstream.status !== 304) return jsonResponse(upstream, newGuest);
  // A figure URL is also opened directly from the evidence viewer.
  const type = upstream.headers.get("content-type") || "";
  if (upstream.ok && !IMAGE_TYPE.test(type)) return unexpected(upstream, "Unsupported figure format.");
  const output = baseHeaders(upstream, newGuest);
  for (const key of ["cache-control", "etag", "last-modified"]) {
    const value = upstream.headers.get(key);
    if (value) output.set(key, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: output });
}

/** Hand the API's signed storage link to the browser, so the PDF never passes through this server. */
async function pdfResponse(upstream: Response, newGuest: string | null): Promise<Response> {
  if (upstream.status !== 302) return jsonResponse(upstream, newGuest);
  const location = upstream.headers.get("location") || "";
  await upstream.body?.cancel();
  if (!location.startsWith("https://")) {
    return Response.json({ detail: "Unexpected response from the RAG API." }, { status: 502 });
  }
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

const handlers: Record<Kind, (upstream: Response, newGuest: string | null) => Promise<Response>> = {
  pdf: pdfResponse,
  figure: figureResponse,
  stream: streamResponse,
  json: jsonResponse,
};

/** A failure to reach or read the API as a JSON error; a visitor who left gets an empty 204. */
function errorResponse(request: Request, error: unknown): Response {
  if (request.signal.aborted) return new Response(null, { status: 204 });
  const status = error instanceof RagError ? error.status : 502;
  const detail = error instanceof RagError ? error.message : "Could not read the RAG API response.";
  const code = error instanceof RagError ? error.code : null;
  return Response.json({ detail, ...(code && { code }) }, { status });
}

/** Work out what kind of request this is, call the API, and hand its answer to that kind's handler. */
async function relay(request: Request, context: Context): Promise<Response> {
  const { path: parts } = await context.params;
  const path = proxyPath(request.method, parts);
  if (!path) return Response.json({ detail: "Unknown API route." }, { status: 404 });

  const sendsBody = hasBody(request.method);
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (sendsBody && contentType !== "application/json") {
    return Response.json({ detail: "Expected a JSON request." }, { status: 415 });
  }

  const kind = kindOf(path);
  const { headers, newGuest } = await upstreamHeaders(request, path, kind);
  try {
    const upstream = await fetchRag(path, {
      method: request.method,
      body: sendsBody ? await request.text() : undefined,
      headers,
      signal: request.signal,
      // The API answers a PDF with a short-lived signed link to storage; hand that redirect to the
      // browser rather than following it here.
      redirect: kind === "pdf" ? "manual" : undefined,
    });
    return await handlers[kind](upstream, newGuest);
  } catch (error) {
    return errorResponse(request, error);
  }
}

/** Read the health check, the document list, the provider catalogue, one image, a PDF's redirect, or saved chats. */
export async function GET(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}

/** Submit a question for retrieval or streaming generation. */
export async function POST(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}

/** Save one question into one of the visitor's chats. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}

/** Delete one of the visitor's chats. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}
