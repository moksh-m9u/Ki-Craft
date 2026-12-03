/** Interpret the backend's HTTP errors without exposing request payloads. */

export class RagError extends Error {
  /** When a refused request may be sent again (from ``Retry-After``), in epoch milliseconds. */
  readonly retryAt: number | null;

  constructor(readonly status: number, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "RagError";
    this.retryAt = retryAfterSeconds && retryAfterSeconds > 0 ? Date.now() + retryAfterSeconds * 1000 : null;
  }
}

/** Turn a failed response into a status and a human-readable message. */
export async function responseError(response: Response): Promise<RagError> {
  const body = await response.json().catch(() => null) as { detail?: unknown } | null;
  const detail = body?.detail;
  const retryAfter = Number(response.headers.get("retry-after")) || undefined;
  if (typeof detail === "string") return new RagError(response.status, detail, retryAfter);
  if (response.status === 422) {
    return new RagError(422, "The RAG API rejected a question setting. Check the limits and model selection.");
  }
  return new RagError(response.status, `The RAG API returned HTTP ${response.status}.`);
}
