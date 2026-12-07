/**
 * Hold the open chat, apply HTTP results to the turn that requested them, and save each question once it ends.
 *
 * A chat is saved on the server (``/v1/chats``), one question at a time: when a question is answered,
 * stopped or fails, it is sent with its chunks and answer to ``PUT /v1/chats/{chat}/turns/{position}``.
 * The first save creates the chat, so a new chat that is never asked anything leaves nothing behind.
 * Saved chats are history only: every question is still answered on its own.
 *
 * Switching chats should feel instant, so a chat is read when the pointer reaches it in the list
 * (``preload``) and kept: clicking it then shows it at once. A kept copy is dropped when a question
 * is saved into that chat or the chat is deleted, so it is never shown out of date from this page.
 */

"use client";

import { useEffect, useRef, useState } from "react";
import { deleteChat, getChat, retrieve, saveTurn, streamAnswer } from "@/lib/rag/client";
import { RagError } from "@/lib/rag/http";
import type { Answer, ModelSettings, Retrieval, SavedChat, SavedTurn } from "@/lib/rag/types";
import { friendlyError } from "./errors";

export type Mode = "answer" | "retrieve";
export type Settings = { mode: Mode; topK: number; maxImages: number; llm?: ModelSettings };

export const defaultSettings: Settings = { mode: "answer", topK: 5, maxImages: 3 };

export type Turn = {
  /** Identifies the turn on this page (React keys, the Citations pane); not stored. */
  id: number;
  /** Its place in the chat, from 0: the position it is saved at. */
  position: number;
  question: string;
  mode: Mode;
  stage: "searching" | "writing" | "complete" | "stopped" | "error";
  retrieval: Retrieval | null;
  text: string;
  answer: Answer | null;
  /** Why the question failed: its status, code, message and when it may be asked again. */
  error: RagError | null;
  seconds: number | null;
};

type Options = {
  /** Called with the chat's id after a question is saved into it, so the list and the address can follow. */
  onSaved?: (chat: string) => void;
};

/** A fresh chat id; the server creates the chat when its first question is saved under it. */
function newChatId(): string {
  return crypto.randomUUID();
}

/** A turn as the server stores it: what the visitor saw, without this page's own fields. */
function toSaved(turn: Turn): SavedTurn {
  const { question, mode, retrieval, text, answer, error, seconds } = turn;
  return {
    question, mode, retrieval, text, answer, seconds,
    stage: turn.stage === "complete" || turn.stage === "error" ? turn.stage : "stopped",
    error: error && { status: error.status, code: error.code, message: error.message },
  };
}

/** Expose the open chat and its controls without coupling them to the chat or citations layout. */
export function useConversation({ onSaved }: Options = {}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [chatId, setChatId] = useState(newChatId);
  /** The chat being opened, marked in the list as soon as it is clicked; null when none is loading. */
  const [opening, setOpening] = useState<string | null>(null);
  /** Why the last save or open failed, in words for the visitor; null once one succeeds. */
  const [notice, setNotice] = useState<string | null>(null);
  const nextId = useRef(0);
  const current = useRef<AbortController | null>(null);
  const runningId = useRef(0);
  /** Counts chat openings, so a slow one that finishes after a newer one is ignored. */
  const openCount = useRef(0);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  /** Chats read from the server (or being read), by id. */
  const loaded = useRef(new Map<string, Promise<SavedChat>>());

  useEffect(() => () => current.current?.abort(), []);

  function update(id: number, change: Partial<Turn> | ((turn: Turn) => Partial<Turn>)): void {
    setTurns((previous) => previous.map((turn) => turn.id === id
      ? { ...turn, ...(typeof change === "function" ? change(turn) : change) }
      : turn));
  }

  function submit(question: string, settings: Settings): number | null {
    if (!question.trim() || current.current || opening !== null) return null;
    const id = ++nextId.current;
    const turn: Turn = {
      id, position: turns.length, question, mode: settings.mode, stage: "searching",
      retrieval: null, text: "", answer: null, error: null, seconds: null,
    };
    setTurns((previous) => [...previous, turn]);
    start(turn, settings);
    return id;
  }

  /** Ask a failed or stopped turn's question again in place, with the current settings; it is saved over the old one. */
  function retry(id: number, question: string, settings: Settings): void {
    const turn = turns.find((each) => each.id === id);
    if (current.current || !turn) return;
    const fresh: Turn = {
      ...turn, question, mode: settings.mode, stage: "searching", retrieval: null, text: "", answer: null, error: null, seconds: null,
    };
    update(id, fresh);
    start(fresh, settings);
  }

  function start(turn: Turn, settings: Settings): void {
    const controller = new AbortController();
    current.current = controller;
    runningId.current = turn.id;
    void run(turn, chatId, settings, controller);
  }

  /**
   * Ask one question and keep the turn up to date as events arrive. Its own copy of the turn follows
   * the same events, so it can be saved when the question ends, into the chat it was asked in, even
   * when the visitor has stopped it or moved to another chat meanwhile.
   */
  async function run(turn: Turn, chat: string, settings: Settings, controller: AbortController): Promise<void> {
    const started = performance.now();
    const { signal } = controller;
    const body = { query: turn.question, top_k: settings.topK };
    let latest = turn;
    const change = (part: Partial<Turn>) => {
      latest = { ...latest, ...part };
      update(turn.id, part);
    };
    const end = (part: Partial<Turn>) => {
      change({ ...part, seconds: (performance.now() - started) / 1000 });
      void persist(chat, latest);
    };
    try {
      if (settings.mode === "retrieve") {
        const retrieval = await retrieve(body, signal);
        if (!signal.aborted) end({ retrieval, stage: "complete" });
        return;
      }
      for await (const event of streamAnswer({
        ...body, max_images: settings.maxImages, ...(settings.llm && { llm: settings.llm }),
      }, signal)) {
        if (signal.aborted) break;
        switch (event.kind) {
          case "retrieval":
            change({ retrieval: event.data, stage: "writing" });
            break;
          case "token":
            change({ text: latest.text + event.data.delta, stage: "writing" });
            break;
          case "done":
            end({ answer: event.data, text: event.data.answer, stage: "complete" });
            return;
          case "error":
            throw new RagError(event.data.status, event.data.message, undefined, event.data.code ?? null);
        }
      }
      if (!signal.aborted) throw new RagError(502, "The answer stream ended early.", undefined, "connection_lost");
      end({ stage: "stopped" });
    } catch (error) {
      if (signal.aborted) {
        end({ stage: "stopped" });
        return;
      }
      end({
        stage: "error",
        error:
          error instanceof RagError
            ? error
            : new RagError(0, "The request was interrupted. Try asking again.", undefined, "connection_lost"),
      });
    } finally {
      if (current.current === controller) current.current = null;
    }
  }

  /** Save one ended question; a failure is reported in ``notice`` and never interrupts the chat. */
  async function persist(chat: string, turn: Turn): Promise<void> {
    try {
      await saveTurn(chat, turn.position, toSaved(turn));
      loaded.current.delete(chat);
      setNotice(null);
      saved.current?.(chat);
    } catch (error) {
      const reason = error instanceof RagError ? friendlyError(error).message : "Try again later.";
      setNotice(`This question was not saved. ${reason}`);
    }
  }

  function stop(): void {
    const controller = current.current;
    if (!controller) return;
    controller.abort();
    current.current = null;
    update(runningId.current, { stage: "stopped" });
  }

  /** Stop any answer and open an empty chat under a new id; the previous chat is already saved. */
  function newChat(): void {
    current.current?.abort();
    current.current = null;
    openCount.current += 1;
    setOpening(null);
    setTurns([]);
    setChatId(newChatId());
  }

  /** Read a chat once and keep it; a failed read is forgotten so the next attempt tries again. */
  function load(id: string): Promise<SavedChat> {
    let chat = loaded.current.get(id);
    if (!chat) {
      chat = getChat(id);
      loaded.current.set(id, chat);
      chat.catch(() => loaded.current.delete(id));
    }
    return chat;
  }

  /** Start reading a chat the visitor is about to open; errors wait until it is opened. */
  function preload(id: string): void {
    if (id !== chatId) load(id).catch(() => undefined);
  }

  /**
   * Stop any answer and show a saved chat as it was; asking in it adds to it. Resolves to "opened",
   * "failed" (the notice says why), or "superseded" when another chat was opened or started meanwhile.
   */
  async function open(id: string): Promise<"opened" | "failed" | "superseded"> {
    current.current?.abort();
    current.current = null;
    const attempt = ++openCount.current;
    setOpening(id);
    try {
      const chat = await load(id);
      if (attempt !== openCount.current) return "superseded";
      setTurns(fromSaved(chat));
      setChatId(id);
      setNotice(null);
      return "opened";
    } catch (error) {
      if (attempt !== openCount.current) return "superseded";
      const reason = error instanceof RagError && error.status !== 404 ? friendlyError(error).message : "It may have been deleted.";
      setNotice(`That chat could not be opened. ${reason}`);
      return "failed";
    } finally {
      if (attempt === openCount.current) setOpening(null);
    }
  }

  /** Delete a saved chat for good and forget the kept copy. */
  async function remove(id: string): Promise<void> {
    await deleteChat(id);
    loaded.current.delete(id);
  }

  /** Turn a saved chat's questions into turns for this page, rebuilding each error. */
  function fromSaved(chat: SavedChat): Turn[] {
    return chat.turns.map((saved) => ({
      ...saved,
      id: ++nextId.current,
      error: saved.error && new RagError(saved.error.status, saved.error.message, undefined, saved.error.code),
    }));
  }

  return { turns, chatId, opening, notice, submit, retry, stop, newChat, open, preload, remove };
}
