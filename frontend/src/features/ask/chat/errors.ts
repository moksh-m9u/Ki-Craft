/** Turn a failed request into words a visitor can act on, chosen by the error's code, never by its wording. */

import { localTime } from "@/lib/format";
import type { RagError } from "@/lib/rag/http";

type FriendlyError = {
  /** What happened and what to do, in one or two sentences. */
  message: string;
  /** Whether asking the same question again is likely to work. */
  retry: boolean;
};

/** Seconds until ``retryAt``, at least 1; null when it is unknown. */
function secondsUntil(retryAt: number | null): number | null {
  return retryAt ? Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)) : null;
}

/**
 * Explain a failed request. The API's own message stays available behind "Details"; its
 * ``code`` (``ErrorResponse`` in api/schemas.py) picks the explanation, and the status covers
 * errors without one.
 */
export function friendlyError(error: RagError): FriendlyError {
  const { status, code, message: detail, retryAt } = error;
  switch (code) {
    case "sign_in_required":
      // The API's 401 messages are written for visitors: sign in, or a guest's free questions are used up.
      return { message: detail || "Sign in to ask a question.", retry: false };
    case "daily_budget_spent": {
      const reset = retryAt ? ` They come back at ${localTime(retryAt)}` : " They come back at midnight UTC";
      return { message: `You have used today's answers.${reset}, or ask with your own API key in Settings.`, retry: false };
    }
    case "rate_limited": {
      const seconds = secondsUntil(retryAt);
      return { message: `You are asking too quickly. Wait ${seconds ? `${seconds} seconds` : "a moment"}, then try again.`, retry: true };
    }
    case "provider_key_rejected":
      return { message: "The model provider rejected your API key. Check it in Settings.", retry: false };
    case "database_unavailable":
      return { message: "KiCraft's database is not answering. Try again in a minute.", retry: true };
    case "provider_rate_limited":
      return { message: "The model has hit its request limit. Wait a minute, then try again.", retry: true };
    case "provider_unavailable":
    case "provider_timeout":
      return { message: "The model is busy right now. Try again in a few seconds.", retry: true };
    case "output_budget_spent":
      return {
        message:
          "The model ran out of room before finishing. Try a narrower question, or raise Max output tokens if you use your own model.",
        retry: false,
      };
    case "chat_limit_reached":
      // The API's message says how many chats may be kept and to delete one.
      return { message: detail, retry: false };
    case "connection_lost":
      return { message: "The connection to KiCraft dropped. The server may be waking up; try again in a moment.", retry: true };
  }
  if (status === 401) return { message: detail || "Sign in to ask a question.", retry: false };
  if (status === 0) {
    return {
      message: "The connection to KiCraft dropped. The server may be waking up; try again in a moment.",
      retry: true,
    };
  }
  if (status === 422) return { message: detail, retry: false };
  if (status >= 500) return { message: "Something went wrong while answering. Try again.", retry: true };
  return { message: detail, retry: false };
}
