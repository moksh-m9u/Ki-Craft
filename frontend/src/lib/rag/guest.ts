/**
 * The guest id of a visitor who is not signed in: a random id kept in a cookie, server side only.
 *
 * Guests may ask a few questions before signing in. The API counts them by this
 * id (per browser) and by the visitor's IP address, and believes the id only
 * because the site's proxy sends it with ``RAG_PROXY_SECRET`` (``api/visitor.py``).
 * Clearing the cookie gives a new id; the API's per-IP limit caps how far that goes.
 */

const name = "kc_guest";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const oneYear = 60 * 60 * 24 * 365;

/** The visitor's guest id from the request's cookie, or a new one when there is none yet. */
export function guestId(request: Request): { id: string; isNew: boolean } {
  const cookies = request.headers.get("cookie") ?? "";
  const saved = cookies.split(";").map((part) => part.trim().split("=")).find(([key]) => key === name)?.[1];
  return saved && uuid.test(saved) ? { id: saved, isNew: false } : { id: crypto.randomUUID(), isNew: true };
}

/** The ``Set-Cookie`` value that keeps a new guest id: a year, this site only, unreadable by scripts. */
export function guestCookie(id: string): string {
  return `${name}=${id}; Path=/; Max-Age=${oneYear}; HttpOnly; Secure; SameSite=Lax`;
}
