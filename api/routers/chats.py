"""Saved chat endpoints: list, read, save into and delete the caller's chats.

The site saves each question once it has ended (answered, stopped or
failed) with ``PUT /v1/chats/{chat_id}/turns/{position}``, lists the chats
in its sidebar with ``GET /v1/chats``, reopens one with
``GET /v1/chats/{chat_id}`` and deletes one with ``DELETE``. A chat is
history, not memory: the query routes never read it, so each question is
still answered on its own.

Whose chats: a signed-in member's, by Clerk user id; a guest's, by the
browser id the site's proxy vouches for (``api/visitor.py``), so a guest
keeps chats until the cookie is cleared, and they do not move to an account
after sign-in. With sign-in off (local development) every caller shares one
owner, ``local``. Another owner's chat answers 404, as if it did not exist.
The storage and its rules live in ``src/db/chats.py``.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response

from api.auth import SignInRequiredError, signed_in_user
from api.limits import RequestTooLargeError, check_burst
from api.openapi_examples import error_responses
from api.schemas import ChatList, ChatPayload, ChatSummaryPayload, ChatTurnBody, ChatTurnPayload
from api.visitor import identify
from config.settings import CHAT_MAX_PER_OWNER, CHAT_MAX_TURNS, CHAT_TURN_MAX_BYTES
from src.db.chats import ChatTurn, delete_chat, list_chats, read_chat, save_turn
from src.db.quota import browser_key

router = APIRouter(tags=["chats"])

# The owner every caller shares while sign-in is off (local development and tests).
LOCAL_OWNER = "local"

_CHAT_ID = Path(description="The chat's id, a UUID the client chose when the chat started.")


async def chat_owner(request: Request, user_id: Annotated[str | None, Depends(signed_in_user)]) -> str:
    """FastAPI dependency: whose chats the caller may see.

    Returns:
        The Clerk user id, ``guest:<browser id>`` for a guest the proxy vouched
        for, or ``local`` when sign-in is off.

    Raises:
        SignInRequiredError: A caller with neither a session nor a vouched-for
            guest id (401); an invalid session token also raises it, in ``signed_in_user``.
    """
    if request.app.state.verifier is None:
        return LOCAL_OWNER
    if user_id is not None:
        return user_id
    guest_id = identify(request, request.app.state.limits.proxy_secret).guest_id
    if guest_id is None:
        raise SignInRequiredError("No guest id vouched for by the site's proxy.", "Sign in to keep your chats.")
    return browser_key(guest_id)


Owner = Annotated[str, Depends(chat_owner)]


@router.get(
    "/chats",
    response_model=ChatList,
    summary="List saved chats",
    description="Returns the caller's saved chats, most recently used first, without their questions.",
    response_description="The caller's chats.",
    responses=error_responses(401, 503),
)
async def get_chats(request: Request, owner: Owner) -> ChatList:
    """List the caller's chats."""
    chats = await request.app.state.service.run_db(list_chats, owner)
    return ChatList(items=[ChatSummaryPayload.model_validate(asdict(chat)) for chat in chats], total=len(chats))


@router.get(
    "/chats/{chat_id}",
    response_model=ChatPayload,
    summary="Read a saved chat",
    description="Returns one of the caller's chats with every saved question, its chunks and its answer.",
    response_description="The chat.",
    responses=error_responses(401, 404, 503),
)
async def get_chat(request: Request, owner: Owner, chat_id: Annotated[UUID, _CHAT_ID]) -> ChatPayload:
    """Return one of the caller's chats.

    Raises:
        HTTPException: 404 when the caller has no chat with that id.
    """
    chat = await request.app.state.service.run_db(read_chat, owner, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    return ChatPayload.model_validate(asdict(chat))


@router.put(
    "/chats/{chat_id}/turns/{position}",
    status_code=204,
    summary="Save a question into a chat",
    description=(
        "Saves one question that has ended, creating the chat when this id is new; saving a "
        f"position again replaces it. A caller may keep {CHAT_MAX_PER_OWNER} chats (409 "
        f"`chat_limit_reached` for one more), each with {CHAT_MAX_TURNS} questions; a body "
        f"over {CHAT_TURN_MAX_BYTES // 1024} KB is refused with 422."
    ),
    response_class=Response,
    responses=error_responses(401, 404, 409, 429, 503),
)
async def put_chat_turn(
    request: Request,
    owner: Owner,
    chat_id: Annotated[UUID, _CHAT_ID],
    position: Annotated[int, Path(ge=0, lt=CHAT_MAX_TURNS, description="0 for the chat's first question, then 1, 2, ...")],
    turn: ChatTurnBody,
) -> Response:
    """Save one question into one of the caller's chats.

    Raises:
        RateLimitError: Too many saves just now (429).
        RequestTooLargeError: The body is over ``CHAT_TURN_MAX_BYTES`` (422).
        HTTPException: 404 when the id belongs to another caller's chat; 409
            when the chat is new and the caller already keeps the most chats.
    """
    limits = request.app.state.limits
    # A guest can clear the cookie that names the browser, so guests are limited by network.
    burst_key = f"ip:{identify(request, limits.proxy_secret).ip}" if owner.startswith("guest:") else owner
    check_burst(limits.saves, burst_key, "saves")
    if len(await request.body()) > CHAT_TURN_MAX_BYTES:
        raise RequestTooLargeError(f"A saved question can be at most {CHAT_TURN_MAX_BYTES // 1024} KB.")
    saved = ChatTurn(position=position, **turn.model_dump(mode="json"))
    result = await request.app.state.service.run_db(save_turn, owner, chat_id, saved, CHAT_MAX_PER_OWNER, CHAT_MAX_TURNS)
    if result == "not_found":
        raise HTTPException(status_code=404, detail="Chat not found.")
    if result == "chat_limit":
        raise HTTPException(status_code=409, detail=f"You can keep {CHAT_MAX_PER_OWNER} chats. Delete one to start another.")
    return Response(status_code=204)


@router.delete(
    "/chats/{chat_id}",
    status_code=204,
    summary="Delete a saved chat",
    description="Deletes one of the caller's chats and all its questions. It cannot be undone.",
    response_class=Response,
    responses=error_responses(401, 404, 503),
)
async def remove_chat(request: Request, owner: Owner, chat_id: Annotated[UUID, _CHAT_ID]) -> Response:
    """Delete one of the caller's chats.

    Raises:
        HTTPException: 404 when the caller has no chat with that id.
    """
    if not await request.app.state.service.run_db(delete_chat, owner, chat_id):
        raise HTTPException(status_code=404, detail="Chat not found.")
    return Response(status_code=204)
