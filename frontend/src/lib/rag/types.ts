/** Data the FastAPI endpoints send across the frontend boundary. */

export type ChunkContent = {
  enhanced_content: string;
  raw_text: string;
  tables_html: string[];
  image_urls: string[];
};

export type RetrievedChunk = ChunkContent & {
  /** Position in this query, used by answer citations such as C1. */
  chunk_id: number;
  record_id: string | null;
  source: string | null;
};

export type StoredChunk = ChunkContent & {
  /** Position in the document, used by the library. */
  chunk_id: number;
  record_id: string;
  source: string;
};

export type Retrieval = {
  query: string;
  num_chunks: number;
  total_images: number;
  total_tables: number;
  chunks: RetrievedChunk[];
};

export type Figure = {
  label: string;
  url: string;
  chunk_id: number;
  source: string;
};

export type Citations = {
  chunks: number[];
  figures: string[];
  unknown: string[];
};

export type Usage = {
  model: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  latency_ms: number | null;
  prompt_images: number;
  chunks_used: number;
  estimated_cost_usd: number | null;
};

export type Answer = {
  answer: string;
  figures: Figure[];
  citations: Citations;
  usage: Usage | null;
};

export type QueryEvent =
  | { kind: "retrieval"; data: Retrieval }
  | { kind: "token"; data: { delta: string } }
  | { kind: "done"; data: Answer }
  | { kind: "error"; data: { status: number; message: string } };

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
