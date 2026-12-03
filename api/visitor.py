"""Who is asking, as far as the API can tell: the visitor's IP address and, for guests, their browser.

Every request from the site reaches this API from Vercel's servers, so the
connection says nothing about the visitor. The site's ``/api/rag`` proxy
names them instead: ``X-Visitor-IP`` (their address) and ``X-Guest-Id`` (a
random id it keeps in a cookie for visitors who are not signed in), sent with
``RAG_PROXY_SECRET`` in ``X-Proxy-Secret``. The API believes those headers
only when the secret matches (compared in constant time), so a caller who
skips the site cannot pose as another visitor or as a guest.

``api/limits.py`` keys its limits by what ``identify`` returns.
"""

from __future__ import annotations

import hmac
import re
from dataclasses import dataclass

from fastapi import Request

# A guest id is a UUID the site generates; anything else is not believed.
_GUEST_ID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")


@dataclass(frozen=True)
class Visitor:
    """The caller of one request.

    Attributes:
        ip: Their IP address: the proxy's word for it, else the last
            ``X-Forwarded-For`` entry (the one Render's own proxy adds; earlier
            entries can be written by the caller), else the connection's address.
        guest_id: Their browser's guest id, only when the proxy vouched for it.
    """

    ip: str
    guest_id: str | None


def identify(request: Request, proxy_secret: str) -> Visitor:
    """Name the caller of ``request``, believing the proxy's headers only with the right secret."""
    sent = request.headers.get("x-proxy-secret", "")
    vouched = bool(proxy_secret) and hmac.compare_digest(sent.encode(), proxy_secret.encode())
    claimed_ip = request.headers.get("x-visitor-ip", "").strip()
    guest_id = request.headers.get("x-guest-id", "").strip().lower()
    if vouched and claimed_ip:
        ip = claimed_ip
    elif request.headers.get("x-forwarded-for", "").strip():
        ip = request.headers["x-forwarded-for"].split(",")[-1].strip()
    else:
        ip = request.client.host if request.client else "unknown"
    return Visitor(ip=ip, guest_id=guest_id if vouched and _GUEST_ID.fullmatch(guest_id) else None)
