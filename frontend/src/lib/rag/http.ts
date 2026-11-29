/** Interpret the backend's HTTP errors without exposing request payloads. */

export class RagError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RagError";
  }
}

/** Turn a failed response into a status and a human-readable message. */
export async function responseError(response: Response): Promise<RagError> {
  const body = await response.json().catch(() => null) as { detail?: unknown } | null;
  const detail = body?.detail;
  if (typeof detail === "string") return new RagError(response.status, detail);
  if (response.status === 422) {
    return new RagError(422, "The RAG API rejected a question setting. Check the limits and model selection.");
  }
  return new RagError(response.status, `The RAG API returned HTTP ${response.status}.`);
}
