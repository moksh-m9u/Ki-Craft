"""Answer endpoints: retrieve chunks, then generate an answer from them.

``/v1/query`` returns the whole answer at once and ``/v1/query/stream`` sends
it token by token over Server-Sent Events. Both use the server's default
model, or the provider, model and API key in the body's
optional ``llm`` object. The paths below are short; ``api/main.py`` adds the
``/v1`` prefix.

Both pass ``admit_question`` (``api/limits.py``) before any work: a
signed-in member spends their daily token budget, a guest one of their free
questions (only through the site's proxy), and a failed answer gives it
back. The answer's token counts are not sent to the client; they settle the
budget and are recorded in the LangSmith trace.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Generator
from contextlib import closing
from typing import Annotated

from anyio import CancelScope
from fastapi import APIRouter, Body, Depends, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import iterate_in_threadpool, run_in_threadpool

from api.auth import signed_in_user
from api.limits import Charge, admit_question
from api.openapi_examples import QUERY_BODY_EXAMPLES, error_responses
from api.responses import answer_payload, retrieve_response
from api.schemas import QueryRequest, QueryResponse
from api.service import RAGService
from src.models.llm import ChosenModel, LLMProviderError
from src.logger import get_logger
from src.retrieval.generate import ChunksFound, FiguresChosen, Finished, Token
from src.retrieval.prompt import PromptFigure

logger = get_logger(__name__)
router = APIRouter(tags=["query"])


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
        "Without `llm` the server's default model answers, and `top_k` and "
        "`max_images` have smaller caps (10 and 1 to 5 by default; 422 above them). "
        "Signed-in members spend a daily budget; without a session token, a guest "
        "vouched for by the site's proxy may ask a few smaller questions, and anyone "
        "else gets 401. "
        "With `llm` the given provider and model answer using your `api_key`. A provider or model "
        "not in the server's catalogue returns 422; a provider failure (bad key, "
        "quota, timeout, empty answer) returns 502."
    ),
    response_description="The retrieved chunks, the answer and the figures it drew on.",
    responses=error_responses(401, 429, 502, 503),
)
async def query(
    request: Request,
    req: Annotated[QueryRequest, Body(openapi_examples=QUERY_BODY_EXAMPLES)],
    user_id: Annotated[str | None, Depends(signed_in_user)],
) -> QueryResponse:
    """Retrieve chunks and generate a full answer.

    Raises:
        UnknownModelError: When ``llm`` names a provider or model that is
            not in the catalogue; ``api/main.py`` maps it to 422.
        RateLimitError: Too many questions just now, or today's token
            budget is spent (429).
    """
    service = request.app.state.service
    model = service.choose_model(req.llm)
    charge = await admit_question(request, user_id, req)
    try:
        answer, chunks, figures, usage = await service.answer(req.query, req.top_k, req.max_images, model)
    except Exception:
        await run_in_threadpool(charge.finish, None)
        raise
    await run_in_threadpool(charge.finish, usage)
    retrieval = retrieve_response(req.query, chunks)
    result = answer_payload(answer, retrieval.num_chunks, figures)
    return QueryResponse(**retrieval.model_dump(), **result.model_dump())


def _sse(event: str, data: dict) -> str:
    """Format one Server-Sent Events frame."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _stream_frames(
    service: RAGService,
    req: QueryRequest,
    model: ChosenModel,
    charge: Charge,
) -> Generator[str, None, None]:
    """Format the service events as SSE frames.

    The ``retrieval`` frame goes out as soon as the chunks are found, before
    the model is called, so a client can show the evidence while the model
    is still thinking. Retrieval and store failures happen before that first
    frame and so are still HTTP errors; a model failure at any point after
    it, before or after the first token, ends the stream with an ``error``
    event (the 200 status has already been sent). The answer's usage settles
    the asker's count when the ``done`` event goes out; an ``error`` event
    gives the question back.
    """
    events = service.stream_answer(req.query, req.top_k, req.max_images, model)
    with closing(events):
        # Retrieval runs before the try below, so its failures stay HTTP errors.
        for event in events:
            if isinstance(event, ChunksFound):
                retrieval = retrieve_response(req.query, event.chunks)
                break
        else:
            raise RuntimeError("The answer stream ended before retrieval finished.")
        yield _sse("retrieval", retrieval.model_dump())
        figures: list[PromptFigure] = []
        tokens: list[str] = []
        try:
            for event in events:
                match event:
                    case FiguresChosen(figures=chosen):
                        figures = chosen
                    case Token(text=text):
                        tokens.append(text)
                        yield _sse("token", {"delta": text})
                    case Finished(usage=usage):
                        charge.finish(usage)
                        result = answer_payload("".join(tokens), retrieval.num_chunks, figures)
                        yield _sse("done", {"num_chunks": retrieval.num_chunks, **result.model_dump()})
        except LLMProviderError as exc:
            charge.finish(None)
            yield _sse("error", {"status": 502, "code": exc.code, "message": str(exc)})
        except Exception:
            logger.exception("Unexpected failure while streaming an answer")
            charge.finish(None)
            yield _sse("error", {"status": 500, "code": "internal_error", "message": "Internal server error"})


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
        "| `done` | `answer`, `num_chunks`, `figures`, `citations` |\n"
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

    An invalid model raises UnknownModelError (422) and a limit
    RateLimitError (429). Store and retrieval errors before the first frame
    reach the application's HTTP error handlers; model errors arrive later,
    as ``error`` events.
    """
    service = request.app.state.service
    model = service.choose_model(req.llm)
    await service.ensure_ready()
    charge = await admit_question(request, user_id, req)
    frames = _stream_frames(service, req, model, charge)
    # StreamingResponse sends HTTP headers before it reads the body iterator,
    # so the retrieval frame is built first: a store failure is still an HTTP error.
    try:
        first_frame = await run_in_threadpool(next, frames)
    except Exception:
        await run_in_threadpool(charge.finish, None)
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

    return StreamingResponse(generate(), media_type="text/event-stream")
