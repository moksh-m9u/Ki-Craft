/** Browser transport for the Ask feature. Views never handle raw SSE frames. */

import { RagError, responseError } from "./http";
import { ragPaths } from "./paths";
import { readSse } from "./sse";
import type {
  Allowance, ChatSummary, DocumentList, Provider, QueryEvent, QueryRequest, Retrieval, RetrieveRequest, SavedChat, SavedTurn,
} from "./types";

async function request(path: string, init: RequestInit): Promise<Response> {
  const response = await fetch(`/api/rag${path}`, init);
  if (!response.ok) throw await responseError(response);
  return response;
}

/** Run retrieval without asking the model to generate an answer. */
export async function retrieve(body: RetrieveRequest, signal: AbortSignal): Promise<Retrieval> {
  const response = await request(ragPaths.retrieve, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return response.json() as Promise<Retrieval>;
}

/** Stream retrieval, answer tokens, and final citations from FastAPI. */
export async function* streamAnswer(body: QueryRequest, signal: AbortSignal): AsyncGenerator<QueryEvent> {
  const response = await request(ragPaths.stream, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    throw new RagError(502, "The backend did not return an answer stream.");
  }
  for await (const { event, data } of readSse(response.body)) {
    if (event === "retrieval" || event === "token" || event === "done" || event === "error") {
      yield { kind: event, data: JSON.parse(data) } as QueryEvent;
    }
  }
}

/** Load the server's model picker options only when requested. */
export async function getProviders(signal: AbortSignal): Promise<Provider[]> {
  const response = await request(ragPaths.providers, { signal });
  const data = await response.json() as { items: Provider[] };
  return data.items;
}

/** What the visitor has left to ask today. */
export async function getAllowance(signal: AbortSignal): Promise<Allowance> {
  const response = await request(ragPaths.allowance, { signal, cache: "no-store" });
  return response.json() as Promise<Allowance>;
}

/** Ask the API whether it is up; on a sleeping Render instance this also wakes it. */
export async function checkHealth(signal: AbortSignal): Promise<void> {
  await request(ragPaths.health, { signal });
}

/** List the indexed documents, for views that render before the API answers. */
export async function listDocuments(signal: AbortSignal): Promise<DocumentList> {
  const response = await request(ragPaths.documents, { signal });
  return response.json() as Promise<DocumentList>;
}

/** The visitor's saved chats, most recently used first. */
export async function listChats(signal?: AbortSignal): Promise<ChatSummary[]> {
  const response = await request(ragPaths.chats, { signal, cache: "no-store" });
  const data = await response.json() as { items: ChatSummary[] };
  return data.items;
}

/** One of the visitor's saved chats with its questions. */
export async function getChat(id: string, signal?: AbortSignal): Promise<SavedChat> {
  const response = await request(ragPaths.chat(id), { signal, cache: "no-store" });
  return response.json() as Promise<SavedChat>;
}

/** Save a question that has ended into a chat; the first save creates the chat. */
export async function saveTurn(id: string, position: number, turn: SavedTurn): Promise<void> {
  await request(ragPaths.chatTurn(id, position), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(turn),
  });
}

/** Delete one of the visitor's chats for good. */
export async function deleteChat(id: string): Promise<void> {
  await request(ragPaths.chat(id), { method: "DELETE" });
}
