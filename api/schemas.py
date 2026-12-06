"""Pydantic request/response models for the FastAPI layer.

Every field carries a description and a sample value, and every response
model an example, so the OpenAPI docs (``/docs``) explain themselves. Whole
request-body examples live with the routes, in ``api/openapi_examples.py``.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from api.error_codes import ERROR_CODES
from config.settings import GENERATION_MAX_IMAGES, QUESTION_MAX_CHARS, RETRIEVAL_K


class RetrieveRequest(BaseModel):
    """A question and how many chunks to retrieve for it."""

    query: str = Field(
        ...,
        min_length=1,
        max_length=QUESTION_MAX_CHARS,
        description="The question to answer from the indexed documents.",
        examples=["Tell me about the pin configuration of the LM317."],
    )
    top_k: int = Field(
        RETRIEVAL_K,
        ge=1,
        le=30,
        description=(
            "Number of chunks to retrieve. For /v1/query every retrieved chunk's "
            "text and tables go to the model, so this also sets the context size."
        ),
        examples=[RETRIEVAL_K],
    )


class LLMSettings(BaseModel):
    """The model that answers, and your API key for its provider."""

    provider: str = Field(
        ...,
        description="Provider ID: `gemini`, `groq`, `huggingface` or `openai`.",
        examples=["gemini"],
    )
    model: str = Field(
        ...,
        description="Model ID from the server's catalogue for that provider.",
        examples=["gemini-3.5-flash-lite"],
    )
    # Required, so a caller can never run the server's own key against a model
    # of their choice. SecretStr prints as ********** in logs and dumps.
    api_key: SecretStr = Field(
        ...,
        min_length=1,
        description="Your API key for the provider. Used for this request only; never stored or logged.",
    )
    temperature: float = Field(
        0.0,
        ge=0.0,
        le=2.0,
        description="Sampling temperature. Ignored by models with fixed sampling.",
        examples=[0.0],
    )
    max_tokens: int | None = Field(
        None,
        ge=1,
        le=8192,
        description=(
            "Maximum output tokens, reasoning included. Defaults to the model's "
            "catalogue value: 512, or 2048 for models that reason by default."
        ),
        examples=[512],
    )


class QueryRequest(RetrieveRequest):
    """A question to answer, with optional figure limit and model choice."""

    max_images: int = Field(
        GENERATION_MAX_IMAGES,
        ge=0,
        le=50,
        description=(
            "Maximum figures sent to the model, taken in chunk order; 0 sends all. "
            "Figures cost far more tokens than text. Text-only models get none."
        ),
        examples=[GENERATION_MAX_IMAGES],
    )
    llm: LLMSettings | None = Field(
        None,
        description="Answer with this provider and model using your own key. Omit to use the server's default model.",
    )


class ValidationIssue(BaseModel):
    """One reason a request was rejected."""

    type: str = Field(..., description="Error type.", examples=["missing"])
    loc: list[str | int] = Field(..., description="Where the problem is.", examples=[["body", "llm", "api_key"]])
    msg: str = Field(..., description="What is wrong.", examples=["Field required"])
    ctx: dict[str, Any] | None = Field(None, description="Extra detail for some error types.")


class ValidationErrorResponse(BaseModel):
    """The body of a 422 for an invalid request. The rejected value is never echoed back."""

    detail: list[ValidationIssue]
    code: Literal["invalid_request"] = "invalid_request"


class ErrorResponse(BaseModel):
    """The body of an error response; an invalid request (422) has its own schema."""

    detail: str = Field(..., description="What went wrong, written for people; the wording may change.")
    code: str = Field(
        ...,
        description="What went wrong, for programs; stable across rewording. One of "
        + ", ".join(f"`{code}`" for code in ERROR_CODES if code != "invalid_request")
        + ".",
        examples=["provider_rate_limited"],
    )


class RegionPayload(BaseModel):
    """Where one element of a chunk sits on its PDF page, for highlighting a citation.

    The box is given as fractions of the page's width and height, measured
    from the top-left corner, so it scales to whatever size the page is drawn at.
    """

    page: int = Field(..., ge=1, description="PDF page, counting from 1.", examples=[4])
    x0: float = Field(..., ge=0, le=1, description="Left edge, as a fraction of the page width.", examples=[0.0911])
    y0: float = Field(..., ge=0, le=1, description="Top edge, as a fraction of the page height.", examples=[0.1201])
    x1: float = Field(..., ge=0, le=1, description="Right edge, as a fraction of the page width.", examples=[0.9102])
    y1: float = Field(..., ge=0, le=1, description="Bottom edge, as a fraction of the page height.", examples=[0.4417])
    kind: str = Field(
        ...,
        description="Element type from the PDF parser: `Title`, `NarrativeText`, `ListItem`, `Table`, `Image`, ...",
        examples=["Table"],
    )


class ChunkContent(BaseModel):
    """What a chunk holds; a retrieved chunk and a stored chunk both carry it."""

    enhanced_content: str = Field(..., description="Summary written at ingestion; the text that is searched.")
    raw_text: str = Field("", description="Text extracted from the PDF.")
    tables_html: list[str] = Field(default_factory=list, description="Each table as an HTML `<table>` string.")
    image_urls: list[str] = Field(
        default_factory=list,
        description="Relative URL of each figure, `/v1/images/{record_id}/{position}`.",
    )
    regions: list[RegionPayload] = Field(
        default_factory=list,
        description=(
            "Where the chunk sits in its PDF: one box per element it was built from, in reading order. "
            "A chunk can span two pages. Empty when its position is unknown."
        ),
    )


class ChunkPayload(ChunkContent):
    """One retrieved chunk: its summary, original text, tables and figure URLs."""

    chunk_id: int = Field(..., description="1-based position of the chunk in this response.")
    label: str = Field(..., description="The label the answer cites this chunk by, such as C1.")
    record_id: str = Field(..., description="Stable ID of the chunk in the store; part of its figure URLs.")
    source: str = Field(..., description="Name of the source document.")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "chunk_id": 1,
                "label": "C1",
                "record_id": "004ca22b-a528-444e-9c0e-27c8b5858ff5",
                "enhanced_content": (
                    "The LM317 is an adjustable linear voltage regulator. "
                    "Its three pins are: ADJ (adjust), VOUT (output) and "
                    "VIN (input). The output voltage is set by the resistor "
                    "divider on the ADJ pin."
                ),
                "raw_text": (
                    "Pin 1 (ADJ): adjustment pin used to set output voltage via "
                    "a resistor divider. Pin 2 (VOUT): regulated output. "
                    "Pin 3 (VIN): unregulated input."
                ),
                "tables_html": [
                    "<table><tr><th>Pin</th><th>Name</th><th>Function</th></tr>"
                    "<tr><td>1</td><td>ADJ</td><td>Adjust</td></tr></table>"
                ],
                "image_urls": [
                    "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0",
                    "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/1",
                ],
                "regions": [
                    {"page": 3, "x0": 0.0914, "y0": 0.0965, "x1": 0.3487, "y1": 0.1113, "kind": "Title"},
                    {"page": 3, "x0": 0.0911, "y0": 0.1201, "x1": 0.9102, "y1": 0.4417, "kind": "Table"},
                ],
                "source": "lm317",
            }
        }
    )


class RetrieveResponse(BaseModel):
    """The chunks retrieved for a question."""

    query: str = Field(..., description="The question, as received.")
    num_chunks: int = Field(..., description="Number of chunks returned.")
    chunks: list[ChunkPayload] = Field(default_factory=list, description="The chunks, most relevant first.")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "query": "Tell me about the pin configuration of the LM317.",
                "num_chunks": 2,
                "chunks": [
                    {
                        "chunk_id": 1,
                        "record_id": "004ca22b-a528-444e-9c0e-27c8b5858ff5",
                        "enhanced_content": "The LM317 is an adjustable linear voltage regulator...",
                        "raw_text": "Pin 1 (ADJ): ...",
                        "tables_html": ["<table>..."],
                        "image_urls": [
                            "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0",
                            "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/1",
                        ],
                        "source": "lm317",
                    }
                ],
            }
        }
    )


class FigurePayload(BaseModel):
    """A figure sent to the model. The answer cites it by label, as `[IMG1]`."""

    label: str = Field(..., description="Label in the prompt: `IMG1`, `IMG2`, ...", examples=["IMG1"])
    url: str = Field(
        ...,
        description="Relative URL of the figure, `/v1/images/{record_id}/{position}`.",
        examples=["/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0"],
    )
    chunk_id: int = Field(..., description="`chunk_id` of its chunk in this response.", examples=[1])
    source: str = Field(..., description="Name of the source document.", examples=["lm317"])


class CitationsPayload(BaseModel):
    """What the answer cites, checked against what the prompt held.

    The server reads the finished answer for `[C1]` and `[IMG1]` labels.
    `chunks` and `figures` are citations that point at something the model
    was given; `unknown` are labels that point at nothing, a sign the model
    made a citation up.
    """

    chunks: list[int] = Field(
        default_factory=list,
        description="`chunk_id` of each cited chunk, in the order the answer first cites it.",
        examples=[[1, 2]],
    )
    figures: list[str] = Field(
        default_factory=list,
        description="Label of each cited figure in `figures`, in the order the answer first cites it.",
        examples=[["IMG1"]],
    )
    unknown: list[str] = Field(
        default_factory=list,
        description="Cited labels that match no chunk or sent figure, such as `IMG4` when three were sent.",
        examples=[[]],
    )
    not_stated: bool = Field(
        False,
        description=(
            "Whether the answer says the documents do not state (part of) what was asked, "
            "as the answer prompt tells the model to when the context lacks the answer."
        ),
        examples=[False],
    )


class DocumentSummaryPayload(BaseModel):
    """One indexed document and how much it holds."""

    id: str = Field(..., description="The document's name, its PDF file name without `.pdf`.", examples=["lm317"])
    chunk_count: int = Field(..., description="Stored chunks.", examples=[51])
    image_count: int = Field(..., description="Figures across its chunks.", examples=[40])
    table_count: int = Field(..., description="Tables across its chunks.", examples=[22])
    name: str | None = Field(None, description="The name printed on the document; null when not recorded.", examples=["LM317"])
    maker: str | None = Field(None, description="Who publishes it; null when not recorded.", examples=["Texas Instruments"])
    literature: str | None = Field(
        None, description="The maker's literature number of the ingested revision; null when not recorded.", examples=["SLVS044Z"]
    )


class DocumentList(BaseModel):
    """Every indexed document."""

    items: list[DocumentSummaryPayload] = Field(..., description="The documents, sorted by `id`.")
    total: int = Field(..., description="Number of documents.")


class StoredChunk(ChunkContent):
    """One stored chunk of a document, as the library shows it."""

    record_id: str = Field(..., description="Stable ID of the chunk in the store; part of its figure URLs.")
    chunk_id: int = Field(..., description="Position of the chunk in its document, counting from 1.")
    source: str = Field(..., description="The document's name.")


class ChunkPage(BaseModel):
    """One page of a document's chunks, in reading order."""

    items: list[StoredChunk] = Field(..., description="The chunks on this page.")
    total: int = Field(..., description="Chunks in the whole document.")
    offset: int = Field(..., description="Chunks skipped before this page.")
    limit: int = Field(..., description="Most chunks a page holds, as requested.")


class ModelPayload(BaseModel):
    """One model a request's `llm` object may name, with what it can do and costs."""

    id: str = Field(..., description="Model id to send as `llm.model`.", examples=["gemini-3.5-flash-lite"])
    display_name: str = Field(..., description="Name to show in a model picker.", examples=["Gemini 3.5 Flash-Lite"])
    supports_vision: bool = Field(..., description="Whether it reads images; a text-only model is sent no figures.")
    accepts_temperature: bool = Field(..., description="Whether `llm.temperature` reaches it; when false it is left out.")
    default_max_tokens: int = Field(..., description="Output budget used when `llm.max_tokens` is left out.")
    input_price_per_1m: float = Field(..., description="USD per million input tokens; 0 when unknown.")
    output_price_per_1m: float = Field(..., description="USD per million output tokens; 0 when unknown.")


class ProviderPayload(BaseModel):
    """One model provider and the models it offers."""

    id: str = Field(..., description="Provider id to send as `llm.provider`.", examples=["gemini"])
    display_name: str = Field(..., description="Name to show in a provider picker.", examples=["Google Gemini"])
    models: list[ModelPayload] = Field(..., description="Its models, in catalogue order.")


class ProviderList(BaseModel):
    """Every provider and model a request's `llm` object accepts."""

    items: list[ProviderPayload] = Field(..., description="The providers, in catalogue order.")
    total: int = Field(..., description="Number of providers.")


class AnswerPayload(BaseModel):
    """The answer and what it drew on: the part of `/v1/query` that the stream's `done` event also sends."""

    answer: str = Field(..., description="The generated answer.")
    figures: list[FigurePayload] = Field(
        default_factory=list,
        description="Figures sent to the model, in prompt order. Empty for a text-only model.",
    )
    citations: CitationsPayload = Field(
        default_factory=CitationsPayload,
        description="The chunks and figures the answer cites, and any cited label that matches neither.",
    )


class QueryResponse(RetrieveResponse, AnswerPayload):
    """The retrieved chunks, the generated answer and the figures it drew on."""

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "query": "Tell me about the pin configuration of the LM317.",
                "num_chunks": 2,
                "answer": (
                    "The LM317 is an adjustable linear voltage regulator with "
                    "three pins [C1] [IMG1]. Pin 1 is the adjust (ADJ) pin, used to set the "
                    "output voltage with a resistor divider. Pin 2 is the "
                    "regulated output (VOUT), and pin 3 is the unregulated input "
                    "(VIN). The output voltage is approximately 1.25 V times "
                    "(1 + R2/R1) [C2]."
                ),
                "figures": [
                    {
                        "label": "IMG1",
                        "url": "/v1/images/004ca22b-a528-444e-9c0e-27c8b5858ff5/0",
                        "chunk_id": 1,
                        "source": "lm317",
                    }
                ],
                "citations": {"chunks": [1, 2], "figures": ["IMG1"], "unknown": [], "not_stated": False},
                "chunks": [],
            }
        }
    )


class AllowanceResponse(BaseModel):
    """What the caller has left to ask today, without token counts."""

    kind: Literal["member", "guest", "unlimited"] = Field(
        ..., description="`member` (signed in), `guest` (no account) or `unlimited` (not counted)."
    )
    percent_left: int | None = Field(
        None, ge=0, le=100, description="For a member: the share of today's answer budget left, 0 to 100."
    )
    questions_left: int | None = Field(None, ge=0, description="For a guest: the free questions left before signing in.")
    resets_at: datetime | None = Field(None, description="For a member: when the budget comes back (00:00 UTC).")
    max_question_chars: int = Field(..., ge=1, description="The longest question this caller may send.")
    max_top_k: int = Field(..., ge=1, description="Most chunks per question with the server's model.")
    max_images: int = Field(..., ge=1, description="Most figures per question with the server's model.")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "kind": "member", "percent_left": 72, "questions_left": None, "resets_at": "2026-12-04T00:00:00Z",
                "max_question_chars": 2000, "max_top_k": 10, "max_images": 5,
            }
        }
    )


class ChatTurnError(BaseModel):
    """Why a saved question failed, as the site showed it."""

    status: int = Field(..., ge=0, le=599, description="The HTTP status, or 0 when no response arrived.", examples=[502])
    code: str | None = Field(None, max_length=64, description="The error's `code`, when it had one.", examples=["provider_unavailable"])
    message: str = Field(..., max_length=2000, description="The message shown for it.")


class ChatTurnBody(BaseModel):
    """One question of a chat once it has ended, with what the site received for it."""

    question: str = Field(..., min_length=1, max_length=QUESTION_MAX_CHARS, description="What was asked.")
    mode: Literal["answer", "retrieve"] = Field(..., description="`answer` (chunks, then a written answer) or `retrieve` (chunks only).")
    stage: Literal["complete", "stopped", "error"] = Field(
        ..., description="How it ended; a question still being answered is not saved."
    )
    text: str = Field("", description="The answer as far as it was written.")
    retrieval: RetrieveResponse | None = Field(None, description="The retrieved chunks, as `/v1/retrieve` or the stream's `retrieval` event sent them.")
    answer: AnswerPayload | None = Field(None, description="The finished answer, as the stream's `done` event sent it.")
    error: ChatTurnError | None = Field(None, description="Why it failed; null unless `stage` is `error`.")
    seconds: float | None = Field(None, ge=0, description="Seconds from asking to the end.")


class ChatTurnPayload(ChatTurnBody):
    """A saved question and its place in the chat."""

    position: int = Field(..., ge=0, description="0 for the chat's first question, then 1, 2, ...")


class ChatSummaryPayload(BaseModel):
    """One entry of the chat list."""

    id: UUID = Field(..., description="The chat's id, chosen by the client when the chat started.")
    title: str = Field(..., description="Its first saved question, shortened to one line.")
    updated_at: datetime = Field(..., description="When a question was last saved into it.")


class ChatList(BaseModel):
    """The caller's saved chats."""

    items: list[ChatSummaryPayload] = Field(..., description="The chats, most recently used first.")
    total: int = Field(..., description="Number of chats.")


class ChatPayload(ChatSummaryPayload):
    """A whole saved chat."""

    turns: list[ChatTurnPayload] = Field(..., description="Its questions in the order they were asked.")
