"""Answer endpoints: retrieve chunks, then generate an answer from them.

``/v1/query`` returns the whole answer at once and ``/v1/query/stream`` sends
it token by token over Server-Sent Events. Both use the server's default
model, or the provider, model and API key in the body's
optional ``llm`` object. The paths below are short; ``api/main.py`` adds the
``/v1`` prefix.

Both need a signed-in user (``api/auth.py``) when sign-in is on. A question
answered with the server's model key counts against the user's daily limit
(``src/quota.py``) and is given back if the answer fails; one answered with
the user's own key in ``llm``, or asked by a user in
``QUERY_UNLIMITED_USERS``, is not counted. The ``X-Queries-Remaining``
response header says how many counted questions are left today.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Generator
from contextlib import closing
from typing import Annotated

from anyio import CancelScope
from fastapi import APIRouter, Body, Depends, Request, Response
from fastapi.responses import StreamingResponse
from starlette.concurrency import iterate_in_threadpool, run_in_threadpool

from api.auth import signed_in_user
from api.openapi_examples import QUERY_BODY_EXAMPLES, error_responses
from api.responses import answer_payload, retrieve_response
from api.schemas import QueryRequest, QueryResponse
from api.service import RAGService
from config.settings import QUERY_DAILY_LIMIT, QUERY_UNLIMITED_USERS
from src.llm import ChosenModel, LLMProviderError
from src.logger import get_logger
from src.quota import Allowance

logger = get_logger(__name__)
router = APIRouter(tags=["query"])

REMAINING_HEADER = "X-Queries-Remaining"


class DailyLimitError(Exception):
    """The user has asked today's allowed questions: ``api/main.py`` maps it to 429."""


async def _take_question(service: RAGService, user_id: str | None, req: QueryRequest) -> Allowance | None:
    """Count the question against the user's daily limit, unless it does not count.

    Not counted: sign-in is off (no user), the user's own key pays (``llm``),
    or the user is in ``QUERY_UNLIMITED_USERS``.

    Raises:
        DailyLimitError: The user has no questions left today.
    """
    if user_id is None or req.llm is not None or user_id in QUERY_UNLIMITED_USERS:
        return None
    allowance = await service.take_query(user_id, QUERY_DAILY_LIMIT)
    if allowance is None:
        raise DailyLimitError(
            f"You have asked your {QUERY_DAILY_LIMIT} questions for today. The limit resets at 00:00 UTC, "
            "or ask with your own API key in Settings."
        )
    return allowance


@router.post(
    "/query",
    response_model=QueryResponse,
    summary="Answer a question",
    description=(
        "Retrieves the `top_k` most relevant chunks and returns them with an "
        "answer written from their text, tables and up to `max_images` figures.\n\n"
        "The prompt labels chunks `C1`, `C2`, ... (the `chunk_id` in `chunks`) and "
        "images `IMG1`, `IMG2`, ...; the answer cites them in square brackets, as "
        "`[C1]` or `[IMG1]`. `figures` lists the images sent to the model, and "
        "`citations` the chunks and figures the answer cites, checked against "
        "the prompt: a cited label that matches neither is listed in `unknown`.\n\n"
        "Without `llm` the server's default model answers. With `llm` the given "
        "provider and model answer using your `api_key`. A provider or model "
        "not in the server's catalogue returns 422; a provider failure (bad key, "
        "quota, timeout, empty answer) returns 502."
    ),
    response_description="The retrieved chunks, the answer and the figures it drew on.",
    responses=error_responses(401, 429, 502, 503),
)
async def query(
    request: Request,
    response: Response,
    req: Annotated[QueryRequest, Body(openapi_examples=QUERY_BODY_EXAMPLES)],
    user_id: Annotated[str | None, Depends(signed_in_user)],
) -> QueryResponse:
    """Retrieve chunks and generate a full answer.

    Raises:
        UnknownModelError: When ``llm`` names a provider or model that is
            not in the catalogue; ``api/main.py`` maps it to 422.
        DailyLimitError: When the user has no questions left today (429).
    """
    service = request.app.state.service
    model = service.choose_model(req.llm)
    allowance = await _take_question(service, user_id, req)
    try:
        answer, chunks, figures, usage = await service.answer(req.query, req.top_k, req.max_images, model)
    except Exception:
        if allowance:
            await service.return_query(allowance)
        raise
    if allowance:
        response.headers[REMAINING_HEADER] = str(allowance.remaining)
    retrieval = retrieve_response(req.query, chunks)
    result = answer_payload(answer, retrieval.num_chunks, figures, usage)
    return QueryResponse(**retrieval.model_dump(), **result.model_dump())


def _sse(event: str, data: dict) -> str:
    """Format one Server-Sent Events frame."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _stream_frames(
    service: RAGService,
    req: QueryRequest,
    model: ChosenModel,
    allowance: Allowance | None = None,
) -> Generator[str, None, None]:
    """Format the service events as SSE frames.

    The ``retrieval`` frame goes out as soon as the chunks are found, before
    the model is called, so a client can show the evidence while the model
    is still thinking. Retrieval and store failures happen before that first
    frame and so are still HTTP errors; a model failure at any point after
    it, before or after the first token, ends the stream with an ``error``
    event (the 200 status has already been sent). An ``error`` event gives
    the question back to the user's daily allowance.
    """
    events = service.stream_answer(req.query, req.top_k, req.max_images, model)
    with closing(events):
        _, chunks = next(events)
        _, figures = next(events)
        retrieval = retrieve_response(req.query, chunks)
        yield _sse("retrieval", retrieval.model_dump())
        tokens: list[str] = []
        try:
            for kind, value in events:
                if kind == "token":
                    tokens.append(value)
                    yield _sse("token", {"delta": value})
                elif kind == "usage":
                    result = answer_payload("".join(tokens), retrieval.num_chunks, figures, value)
                    yield _sse("done", {"num_chunks": retrieval.num_chunks, **result.model_dump()})
        except LLMProviderError as exc:
            if allowance:
                service.give_back(allowance)
            yield _sse("error", {"status": 502, "message": str(exc)})
        except Exception:
            logger.exception("Unexpected failure while streaming an answer")
            if allowance:
                service.give_back(allowance)
            yield _sse("error", {"status": 500, "message": "Internal server error"})


@router.post(
    "/query/stream",
    response_class=StreamingResponse,
    summary="Answer a question, streamed",
    description=(
        "Same request body as `POST /v1/query`. The answer arrives as "
        "Server-Sent Events:\n\n"
        "| Event | Data |\n"
        "|---|---|\n"
        "| `retrieval` | The retrieved chunks, as `POST /v1/retrieve` returns them |\n"
        "| `token` | `{\"delta\": \"...\"}`, one per answer fragment |\n"
        "| `done` | `answer`, `num_chunks`, `figures`, `citations`, `usage` |\n"
        "| `error` | `{\"status\": 502, \"message\": \"...\"}`, in place of `done` |\n\n"
        "`retrieval` is sent as soon as the chunks are found, before the model is "
        "called. Errors before it (an invalid `llm`, a store that cannot load) are "
        "ordinary HTTP errors (422, 503). A model failure after it, even before the "
        "first `token`, ends the stream with an `error` event; use `POST /v1/query` "
        "if you need a provider failure as an HTTP 502. Swagger UI shows "
        "the stream only once it ends; use `curl -N` or `fetch` to read it live."
    ),
    response_description="A `text/event-stream` of the events above.",
    responses={200: {"content": {"text/event-stream": {}}}, **error_responses(401, 429, 500, 503)},
)
async def query_stream(
    request: Request,
    req: Annotated[QueryRequest, Body(openapi_examples=QUERY_BODY_EXAMPLES)],
    user_id: Annotated[str | None, Depends(signed_in_user)],
) -> StreamingResponse:
    """Take a question and model options and stream the answer over SSE.

    An invalid model raises UnknownModelError (422) and a spent daily limit
    DailyLimitError (429). Store and retrieval errors before the first frame
    reach the application's HTTP error handlers; model errors arrive later,
    as ``error`` events.
    """
    service = request.app.state.service
    model = service.choose_model(req.llm)
    await service.ensure_ready()
    allowance = await _take_question(service, user_id, req)
    frames = _stream_frames(service, req, model, allowance)
    # StreamingResponse sends HTTP headers before it reads the body iterator,
    # so the retrieval frame is built first: a store failure is still an HTTP error.
    try:
        first_frame = await run_in_threadpool(next, frames)
    except Exception:
        if allowance:
            await service.return_query(allowance)
        raise

    async def generate() -> AsyncIterator[str]:
        """Send the prepared frame and continue the generator off the event loop."""
        try:
            yield first_frame
            async for frame in iterate_in_threadpool(frames):
                yield frame
        finally:
            with CancelScope(shield=True):
                await run_in_threadpool(frames.close)

    headers = {REMAINING_HEADER: str(allowance.remaining)} if allowance else None
    return StreamingResponse(generate(), media_type="text/event-stream", headers=headers)
