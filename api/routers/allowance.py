"""Allowance endpoint: ``GET /v1/allowance`` says what the caller has left to ask today.

The site shows it beside the question box: a signed-in member sees the share
of today's answer budget left, a guest the free questions left before
signing in. The policy and the numbers come from ``api/limits.py:allowance``;
tokens are never sent, so the size of the prompt cannot be worked out.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from api.auth import signed_in_user
from api.limits import allowance
from api.openapi_examples import error_responses
from api.schemas import AllowanceResponse

router = APIRouter(tags=["allowance"])


@router.get(
    "/allowance",
    response_model=AllowanceResponse,
    summary="What is left to ask today",
    description=(
        "With a Clerk session token: `member` and the percentage of today's answer "
        "budget left, with when it resets, or `unlimited`. Without one: `guest` and the "
        "free questions left, which is 0 unless the site's proxy names the guest's browser. "
        "Every caller also gets the largest question they may send with the server's model."
    ),
    response_description="The caller's allowance.",
    responses=error_responses(401, 503),
)
async def get_allowance(
    request: Request, user_id: Annotated[str | None, Depends(signed_in_user)]
) -> AllowanceResponse:
    """Report the caller's allowance."""
    left = await allowance(request, user_id)
    return AllowanceResponse(
        kind=left.kind,
        percent_left=left.percent_left,
        questions_left=left.questions_left,
        resets_at=left.resets_at,
        max_question_chars=left.caps.question_chars,
        max_top_k=left.caps.top_k,
        max_images=left.caps.max_images,
    )
