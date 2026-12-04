/** Interpret the backend's HTTP errors without exposing request payloads. */

export class RagError extends Error {
  /** When a refused request may be sent again (from ``Retry-After``), in epoch milliseconds. */
  readonly retryAt: number | null;

  /**
   * ``status`` is the HTTP status, or 0 when no response arrived. ``code`` says what went wrong in
   * words that never change (the API's error ``code``, or ``connection_lost`` from this site); null
   * when neither gave one. The message is for people and may be reworded.
   */
  constructor(readonly status: number, message: string, retryAfterSeconds?: number, readonly code: string | null = null) {
    super(message);
    this.name = "RagError";
    this.retryAt = retryAfterSeconds && retryAfterSeconds > 0 ? Date.now() + retryAfterSeconds * 1000 : null;
  }
}

/** Turn a failed response into a status and a human-readable message. */
export async function responseError(response: Response): Promise<RagError> {
  const body = await response.json().catch(() => null) as { detail?: unknown; code?: unknown } | null;
  const detail = body?.detail;
  const code = typeof body?.code === "string" ? body.code : null;
  const retryAfter = Number(response.headers.get("retry-after")) || undefined;
  if (typeof detail === "string") return new RagError(response.status, detail, retryAfter, code);
  if (response.status === 422) {
    return new RagError(422, "The RAG API rejected a question setting. Check the limits and model selection.", undefined, code);
  }
  return new RagError(response.status, `The RAG API returned HTTP ${response.status}.`, undefined, code);
}
