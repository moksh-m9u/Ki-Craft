/**
 * Same-origin relay for query streams and original datasheet figures.
 *
 * A question is sent with the signed-in user's Clerk session token as
 * ``Authorization: Bearer``; FastAPI checks it (``api/auth.py``) and counts
 * the answer's tokens against the daily budget. The token stays on the server side:
 * the browser sends only its Clerk cookie to this site.
 *
 * Every request reaches the API from Vercel's servers, so the API cannot see
 * who sent it. The relay names the visitor's IP address in ``X-Visitor-IP``,
 * with ``RAG_PROXY_SECRET`` in ``X-Proxy-Secret`` so the API can believe it;
 * the API limits retrievals per visitor by it (``api/limits.py``).
 */

import { auth } from "@clerk/nextjs/server";
import { RagError } from "@/lib/rag/http";
import { proxyPath } from "@/lib/rag/paths";
import { fetchRag } from "@/lib/rag/server";

type Context = { params: Promise<{ path: string[] }> };

async function relay(request: Request, context: Context): Promise<Response> {
  const { path: parts } = await context.params;
  const path = proxyPath(request.method, parts);
  if (!path) return Response.json({ detail: "Unknown API route." }, { status: 404 });

  const isFigure = path.startsWith("/v1/images/");
  const isStream = path === "/v1/query/stream";
  const isPost = request.method === "POST";
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (isPost && contentType !== "application/json") {
    return Response.json({ detail: "Expected a JSON request." }, { status: 415 });
  }

  const headers = new Headers();
  if (isStream) {
    // A short-lived token (about a minute), fetched for this request only.
    const token = await (await auth()).getToken();
    if (!token) return Response.json({ detail: "Sign in to ask a question." }, { status: 401 });
    headers.set("authorization", `Bearer ${token}`);
  }
  const secret = process.env.RAG_PROXY_SECRET;
  // Vercel sets X-Forwarded-For to the visitor's address itself, so the first entry is theirs.
  const visitor = request.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (secret && visitor && isPost) {
    headers.set("x-visitor-ip", visitor);
    headers.set("x-proxy-secret", secret);
  }
  headers.set("accept", isFigure ? "image/*" : isStream ? "text/event-stream" : "application/json");
  if (isPost) headers.set("content-type", "application/json");
  if (isFigure) {
    for (const key of ["if-none-match", "if-modified-since"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
  }

  try {
    const upstream = await fetchRag(path, {
      method: request.method,
      body: isPost ? await request.text() : undefined,
      headers,
      signal: request.signal,
    });
    const type = upstream.headers.get("content-type") || "";
    // A figure URL is also opened directly from the evidence viewer.
    if (isFigure && upstream.ok && !/^image\/(?:jpeg|png|gif|webp|bmp|tiff|avif)(?:;|$)/i.test(type)) {
      await upstream.body?.cancel();
      return Response.json({ detail: "Unsupported figure format." }, { status: 502 });
    }
    if (!isFigure || (!upstream.ok && upstream.status !== 304)) {
      const expected = isStream && upstream.ok ? "text/event-stream" : "application/json";
      if (!type.startsWith(expected)) {
        await upstream.body?.cancel();
        return Response.json({ detail: "Unexpected response from the RAG API." }, { status: 502 });
      }
    }
    const output = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    });
    if (type) output.set("Content-Type", type);
    // Tokens left of today's budget, and how long to wait after a 429.
    for (const key of ["x-tokens-remaining", "retry-after"]) {
      const value = upstream.headers.get(key);
      if (value) output.set(key, value);
    }
    if (isStream) output.set("X-Accel-Buffering", "no");
    if (isFigure && (upstream.ok || upstream.status === 304)) {
      for (const key of ["cache-control", "etag", "last-modified"]) {
        const value = upstream.headers.get(key);
        if (value) output.set(key, value);
      }
    }
    return new Response(upstream.body, { status: upstream.status, headers: output });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 204 });
    const status = error instanceof RagError ? error.status : 502;
    const detail = error instanceof RagError ? error.message : "Could not read the RAG API response.";
    return Response.json({ detail }, { status });
  }
}

/** Read the health check, the document list, the provider catalogue, or one image. */
export async function GET(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}

/** Submit a question for retrieval or streaming generation. */
export async function POST(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}
