/** Hold one browser conversation and apply HTTP results to the turn that requested them. */

"use client";

import { useEffect, useRef, useState } from "react";
import { retrieve, streamAnswer } from "@/lib/rag/client";
import { RagError } from "@/lib/rag/http";
import type { Answer, ModelSettings, Retrieval } from "@/lib/rag/types";

export type Mode = "answer" | "retrieve";
export type Settings = { mode: Mode; topK: number; maxImages: number; llm?: ModelSettings };

export const defaultSettings: Settings = { mode: "answer", topK: 5, maxImages: 3 };

export type Turn = {
  id: number;
  question: string;
  mode: Mode;
  stage: "searching" | "writing" | "complete" | "stopped" | "error";
  retrieval: Retrieval | null;
  text: string;
  answer: Answer | null;
  error: string | null;
  /** HTTP status of a failed request, or 0 when no response arrived. */
  errorStatus: number | null;
  /** When a refused question may be asked again, in epoch milliseconds, from ``Retry-After``. */
  errorRetryAt: number | null;
  seconds: number | null;
};

/** Expose request state and controls without coupling them to chat or citations layout. */
export function useConversation() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const nextId = useRef(0);
  const current = useRef<AbortController | null>(null);
  const runningId = useRef(0);

  useEffect(() => () => current.current?.abort(), []);

  function update(id: number, change: Partial<Turn> | ((turn: Turn) => Partial<Turn>)): void {
    setTurns((previous) => previous.map((turn) => turn.id === id
      ? { ...turn, ...(typeof change === "function" ? change(turn) : change) }
      : turn));
  }

  function submit(question: string, settings: Settings): number | null {
    if (!question.trim() || current.current) return null;
    const id = ++nextId.current;
    const controller = new AbortController();
    current.current = controller;
    setTurns((previous) => [...previous, {
      id, question, mode: settings.mode, stage: "searching", retrieval: null, text: "", answer: null, error: null, errorStatus: null, errorRetryAt: null, seconds: null,
    }]);
    runningId.current = id;
    void run(id, question, settings, controller);
    return id;
  }

  /** Ask a failed or stopped turn's question again in place, with the current settings. */
  function retry(id: number, question: string, settings: Settings): void {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    runningId.current = id;
    update(id, { mode: settings.mode, stage: "searching", retrieval: null, text: "", answer: null, error: null, errorStatus: null, errorRetryAt: null, seconds: null });
    void run(id, question, settings, controller);
  }

  async function run(id: number, question: string, settings: Settings, controller: AbortController): Promise<void> {
    const started = performance.now();
    const { signal } = controller;
    const body = { query: question, top_k: settings.topK };
    const elapsed = () => (performance.now() - started) / 1000;
    try {
      if (settings.mode === "retrieve") {
        const retrieval = await retrieve(body, signal);
        if (!signal.aborted) update(id, { retrieval, stage: "complete", seconds: elapsed() });
        return;
      }
      for await (const event of streamAnswer({
        ...body, max_images: settings.maxImages, ...(settings.llm && { llm: settings.llm }),
      }, signal)) {
        if (signal.aborted) return;
        switch (event.kind) {
          case "retrieval":
            update(id, { retrieval: event.data, stage: "writing" });
            break;
          case "token":
            update(id, (turn) => ({ text: turn.text + event.data.delta, stage: "writing" }));
            break;
          case "done":
            update(id, { answer: event.data, text: event.data.answer, stage: "complete", seconds: elapsed() });
            return;
          case "error":
            throw new RagError(event.data.status, event.data.message);
        }
      }
      throw new RagError(502, "The answer stream ended early.");
    } catch (error) {
      if (signal.aborted) return;
      update(id, {
        stage: "error",
        error: error instanceof RagError ? error.message : "The request was interrupted. Try asking again.",
        errorStatus: error instanceof RagError ? error.status : 0,
        errorRetryAt: error instanceof RagError ? error.retryAt : null,
        seconds: elapsed(),
      });
    } finally {
      if (current.current === controller) current.current = null;
    }
  }

  function stop(): void {
    const controller = current.current;
    if (!controller) return;
    controller.abort();
    current.current = null;
    update(runningId.current, { stage: "stopped" });
  }

  function clear(): void {
    current.current?.abort();
    current.current = null;
    setTurns([]);
  }

  return { turns, submit, retry, stop, clear };
}
