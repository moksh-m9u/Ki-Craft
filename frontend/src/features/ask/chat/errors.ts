/** Turn the API's error status and detail into words a visitor can act on. */

type FriendlyError = {
  /** What happened and what to do, in one or two sentences. */
  message: string;
  /** Whether asking the same question again is likely to work. */
  retry: boolean;
};

/** A moment as the viewer's own clock shows it, with their time zone: "5:30 AM GMT+5:30". */
function localTime(epochMs: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(epochMs);
}

/**
 * Explain a failed request. ``status`` is the HTTP status (0 when the browser never got
 * one), ``detail`` the API's own message, which stays available behind "Details", and
 * ``retryAt`` when a refused request may be sent again (from ``Retry-After``).
 */
export function friendlyError(status: number, detail: string, retryAt: number | null = null): FriendlyError {
  if (status === 401) {
    return { message: "Your session ended. Sign in again to ask.", retry: false };
  }
  if (status === 429 && /today's .*tokens/i.test(detail)) {
    const reset = retryAt ? ` It resets at ${localTime(retryAt)}` : " It resets at midnight UTC";
    return { message: `You have used today's answer budget.${reset}, or ask with your own API key in Settings.`, retry: false };
  }
  if (status === 429 && /too many/i.test(detail)) {
    const seconds = retryAt ? Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)) : null;
    return { message: `You are asking too quickly. Wait ${seconds ? `${seconds} seconds` : "a moment"}, then try again.`, retry: true };
  }
  if (/rejected the API key/i.test(detail)) {
    return { message: "The model provider rejected your API key. Check it in Settings.", retry: false };
  }
  if (/database/i.test(detail)) {
    return { message: "KiCraft's database is not answering. Try again in a minute.", retry: true };
  }
  if (/\b(?:429|rate.?limit|quota|resource.?exhausted|too many requests)\b/i.test(detail) || status === 429) {
    return { message: "The model has hit its request limit. Wait a minute, then try again.", retry: true };
  }
  if (/\b(?:503|overloaded|unavailable|high demand|try again later)\b/i.test(detail)) {
    return { message: "The model is busy right now. Try again in a few seconds.", retry: true };
  }
  if (/whole output budget/i.test(detail)) {
    return { message: "The model ran out of room before finishing. Try a narrower question, or raise Max output tokens if you use your own model.", retry: false };
  }
  if (status === 0 || /could not reach|ended early|interrupted/i.test(detail)) {
    return { message: "The connection to KiCraft dropped. The server may be waking up; try again in a moment.", retry: true };
  }
  if (status === 422) {
    return { message: detail, retry: false };
  }
  if (status >= 500) {
    return { message: "Something went wrong while answering. Try again.", retry: true };
  }
  return { message: detail, retry: false };
}
