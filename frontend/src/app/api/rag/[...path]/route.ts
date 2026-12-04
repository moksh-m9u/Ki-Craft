/**
 * Same-origin relay for query streams, original datasheet figures, and the
 * redirect to a datasheet's PDF.
 *
 * A question, and the allowance check beside the question box, carry who is
 * asking. A signed-in member's Clerk session token goes as
 * ``Authorization: Bearer``; FastAPI checks it (``api/auth.py``) and counts the
 * answer against the daily budget. The token stays on the server side: the
 * browser sends only its Clerk cookie to this site. A visitor who is not
 * signed in is a guest, named by a random id in a cookie (``lib/rag/guest.ts``),
 * and may ask a few questions before signing in.
 *
 * Every request reaches the API from Vercel's servers, so the API cannot see
 * who sent it. The relay names the visitor's IP address in ``X-Visitor-IP``
 * and a guest's id in ``X-Guest-Id``, with ``RAG_PROXY_SECRET`` in
 * ``X-Proxy-Secret`` so the API can believe them (``api/visitor.py``).
 */

import { auth } from "@clerk/nextjs/server";
import { guestCookie, guestId } from "@/lib/rag/guest";
import { RagError } from "@/lib/rag/http";
import { isDocumentPdf, proxyPath, ragPaths } from "@/lib/rag/paths";
import { fetchRag } from "@/lib/rag/server";

type Context = { params: Promise<{ path: string[] }> };

async function relay(request: Request, context: Context): Promise<Response> {
  const { path: parts } = await context.params;
  const path = proxyPath(request.method, parts);
  if (!path) return Response.json({ detail: "Unknown API route." }, { status: 404 });

  const isFigure = path.startsWith("/v1/images/");
  const isPdf = isDocumentPdf(path);
  const isStream = path === ragPaths.stream;
  const asks = isStream || path === ragPaths.allowance;
  const isPost = request.method === "POST";
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (isPost && contentType !== "application/json") {
    return Response.json({ detail: "Expected a JSON request." }, { status: 415 });
  }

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
  if (secret && visitor && (isPost || asks)) {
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
      // The API answers with a short-lived signed link to storage. Hand that redirect to the
      // browser rather than following it here, so the PDF goes from storage to the browser
      // and never through this server.
      redirect: isPdf ? "manual" : undefined,
    });
    if (isPdf && upstream.status === 302) {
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
    // How long to wait after a 429.
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) output.set("retry-after", retryAfter);
    if (newGuest) output.append("set-cookie", guestCookie(newGuest));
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
    const code = error instanceof RagError ? error.code : null;
    return Response.json({ detail, ...(code && { code }) }, { status });
  }
}

/** Read the health check, the document list, the provider catalogue, one image, or a PDF's redirect. */
export async function GET(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}

/** Submit a question for retrieval or streaming generation. */
export async function POST(request: Request, context: Context): Promise<Response> {
  return relay(request, context);
}
