/** Data the FastAPI endpoints send across the frontend boundary. */

/** Where one element of a chunk sits on its PDF page, as fractions of the page from its top-left corner. */
export type Region = {
  /** PDF page, counting from 1. */
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Element type from the PDF parser: Title, NarrativeText, Table, Image, ... */
  kind: string;
};

export type ChunkContent = {
  enhanced_content: string;
  raw_text: string;
  tables_html: string[];
  image_urls: string[];
  /** One box per element the chunk was built from; empty when its position is unknown. */
  regions: Region[];
};

type RetrievedChunk = ChunkContent & {
  /** Position in this query: the number the answer's citations list (citations.chunks). */
  chunk_id: number;
  /** How the answer cites this chunk, such as C1; written by the API, never built here. */
  label: string;
  record_id: string;
  source: string;
};

export type StoredChunk = ChunkContent & {
  /** Reading order in the document, used by the library; unrelated to the C labels. */
  chunk_id: number;
  record_id: string;
  source: string;
};

export type Retrieval = {
  query: string;
  num_chunks: number;
  chunks: RetrievedChunk[];
};

export type Figure = {
  label: string;
  url: string;
  /** The chunk_id of the retrieved chunk the figure belongs to. */
  chunk_id: number;
  source: string;
};

export type Citations = {
  chunks: number[];
  figures: string[];
  unknown: string[];
  /** The answer says the documents do not state (part of) what was asked; the API reads the prompt's wording. */
  not_stated: boolean;
};

export type Answer = {
  answer: string;
  figures: Figure[];
  citations: Citations;
};

/** The largest question this visitor may send with KiCraft's model; larger ones are refused with 422. */
export type QuestionCaps = { max_question_chars: number; max_top_k: number; max_images: number };

/** What the visitor has left to ask today: a member's share of the budget, or a guest's free questions. */
export type Allowance = QuestionCaps & (
  | { kind: "member"; percent_left: number; resets_at: string }
  | { kind: "guest"; questions_left: number }
  | { kind: "unlimited" }
);

export type QueryEvent =
  | { kind: "retrieval"; data: Retrieval }
  | { kind: "token"; data: { delta: string } }
  | { kind: "done"; data: Answer }
  | { kind: "error"; data: { status: number; code?: string; message: string } };

export type RetrieveRequest = { query: string; top_k: number };
export type ModelSettings = {
  provider: string;
  model: string;
  api_key: string;
  temperature?: number;
  max_tokens?: number;
};
export type QueryRequest = RetrieveRequest & { max_images: number; llm?: ModelSettings };

export type IndexedDocument = {
  id: string;
  chunk_count: number;
  image_count: number;
  table_count: number;
  /** The name printed on the document, such as LM317; null when ingestion was not given one. */
  name: string | null;
  maker: string | null;
  /** The maker's literature number of the ingested revision, such as SLVS044Z. */
  literature: string | null;
};

export type DocumentList = { items: IndexedDocument[]; total: number };

export type ChunkPage = {
  items: StoredChunk[];
  total: number;
  offset: number;
  limit: number;
};

export type Provider = {
  id: string;
  display_name: string;
  models: {
    id: string;
    display_name: string;
    supports_vision: boolean;
    accepts_temperature: boolean;
    default_max_tokens: number;
  }[];
};

/** One question of a saved chat once it ended, as ``PUT /v1/chats/{id}/turns/{position}`` takes it. */
export type SavedTurn = {
  question: string;
  mode: "answer" | "retrieve";
  stage: "complete" | "stopped" | "error";
  text: string;
  retrieval: Retrieval | null;
  answer: Answer | null;
  error: { status: number; code: string | null; message: string } | null;
  seconds: number | null;
};

/** One entry of the chat list; the title is the chat's first question. */
export type ChatSummary = { id: string; title: string; updated_at: string };

/** A whole saved chat, its questions in the order they were asked. */
export type SavedChat = ChatSummary & { turns: (SavedTurn & { position: number })[] };
