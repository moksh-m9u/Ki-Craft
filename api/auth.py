"""Sign-in for the query routes: check the Clerk session token on each request.

Where it sits: the site signs people in with Clerk. Its ``/api/rag`` proxy
asks Clerk for the signed-in user's session token and forwards it to this API
as ``Authorization: Bearer <token>``. The query routes declare
``signed_in_user`` as a dependency, so FastAPI runs it before the route: it
returns the user id, None when the request carries no token (a guest, whom
``api/limits.py`` then admits or refuses), or raises ``SignInRequiredError``
(401) for a token that is not valid.

A session token is a JWT: a header, a set of claims and a signature, each
base64-encoded. Clerk signs it with its private key (RS256). Only Clerk holds
that key, so a token that verifies against Clerk's public key was made by
Clerk and has not been changed since. The public keys are published at the
instance's JWKS URL (``<CLERK_ISSUER>/.well-known/jwks.json``); the token
header's ``kid`` says which key signed it. PyJWT's ``PyJWKClient`` downloads
them on first use and caches them, so most requests need no network call.

Besides the signature, a token must:

* not be expired (``exp``) or used before its start (``nbf``); Clerk tokens
  last about a minute and the site refreshes them;
* come from this Clerk instance (``iss`` equals ``CLERK_ISSUER``);
* have been issued to one of this project's sites (``azp`` in
  ``CLERK_AUTHORIZED_PARTIES``), so a token from another Clerk site is
  refused;
* name a user (``sub``), the id the limits count by (``api/limits.py``).

With ``CLERK_ISSUER`` unset, sign-in is off and ``signed_in_user`` returns
None: for local development and the tests, never for the deployed API.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import jwt
from fastapi import Request
from starlette.concurrency import run_in_threadpool

from config.settings import CLERK_AUTHORIZED_PARTIES, CLERK_ISSUER
from src.logger import get_logger

logger = get_logger(__name__)

# Seconds of clock difference allowed between Clerk and this server.
_CLOCK_LEEWAY_SECONDS = 5


class SignInRequiredError(Exception):
    """Signing in is needed to go on: ``api/main.py`` maps it to 401.

    The error's own text, which can say why a token failed, goes only to
    the log; the response shows ``public``.
    """

    def __init__(self, reason: str, public: str = "Sign in to ask a question.") -> None:
        super().__init__(reason)
        self.public = public


class SignInUnavailableError(Exception):
    """Clerk's public keys could not be downloaded: ``api/main.py`` maps it to 503."""


@dataclass(frozen=True)
class SessionVerifier:
    """Checks Clerk session tokens for one Clerk instance.

    Attributes:
        issuer: The Clerk Frontend API URL the tokens must name as ``iss``.
        authorized_parties: The site origins a token's ``azp`` may name.
        signing_key: Returns the public key that signed a token, chosen by
            its ``kid``; normally ``PyJWKClient``, a fixed key in tests.
    """

    issuer: str
    authorized_parties: frozenset[str]
    signing_key: Callable[[str], object]

    def user_id(self, token: str) -> str:
        """The Clerk user id of a valid session token.

        Raises:
            SignInRequiredError: The token is malformed, signed by another
                key, expired, from another issuer or site, or names no user.
            SignInUnavailableError: The public keys could not be downloaded.
        """
        try:
            key = self.signing_key(token)
        except jwt.PyJWKClientConnectionError as exc:
            raise SignInUnavailableError(f"Could not read Clerk's signing keys: {exc}") from exc
        except (jwt.PyJWTError, ValueError) as exc:
            raise SignInRequiredError(f"Invalid session token: {exc}") from exc
        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                issuer=self.issuer,
                leeway=_CLOCK_LEEWAY_SECONDS,
                options={"require": ["exp", "nbf", "iss", "sub"]},
            )
        except (jwt.PyJWTError, ValueError) as exc:
            raise SignInRequiredError(f"Invalid session token: {exc}") from exc
        if claims.get("azp") not in self.authorized_parties:
            raise SignInRequiredError("Session token was issued to another site.")
        return claims["sub"]


def build_verifier() -> SessionVerifier | None:
    """A verifier for the configured Clerk instance, or None when sign-in is off.

    Raises:
        RuntimeError: ``CLERK_ISSUER`` is set but no site may use it
            (``CLERK_AUTHORIZED_PARTIES`` is empty), which would refuse
            every token.
    """
    if not CLERK_ISSUER:
        logger.warning("CLERK_ISSUER is not set: sign-in is off and questions are not limited.")
        return None
    if not CLERK_AUTHORIZED_PARTIES:
        raise RuntimeError("CLERK_ISSUER is set, so CLERK_AUTHORIZED_PARTIES must list the site origins.")
    keys = jwt.PyJWKClient(f"{CLERK_ISSUER}/.well-known/jwks.json", cache_keys=True)
    return SessionVerifier(
        issuer=CLERK_ISSUER,
        authorized_parties=CLERK_AUTHORIZED_PARTIES,
        signing_key=lambda token: keys.get_signing_key_from_jwt(token).key,
    )


async def signed_in_user(request: Request) -> str | None:
    """FastAPI dependency: the signed-in user's id, or None when sign-in is off or no token was sent.

    Raises:
        SignInRequiredError: A token was sent and is not valid, or the
            ``Authorization`` header is not a Bearer token.
    """
    verifier: SessionVerifier | None = request.app.state.verifier
    header = request.headers.get("authorization", "")
    if verifier is None or not header:
        return None
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise SignInRequiredError("Sign in to ask a question.")
    # The first call per key downloads the JWKS, a blocking request, so it runs off the event loop.
    return await run_in_threadpool(verifier.user_id, token.strip())
