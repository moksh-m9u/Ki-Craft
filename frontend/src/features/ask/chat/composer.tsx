/** Fixed chat composer with keyboard submission, stopping, and the API's question limit. */

"use client";

import { useEffect, useRef } from "react";
import { unindexedParts } from "@/lib/content/parts";
import { datasheetRequestHref } from "@/lib/content/site";
import type { Mode } from "./use-conversation";

type Props = {
  draft: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onSettings: () => void;
  mode: Mode;
  running: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  /** Ids of the indexed documents, to flag part numbers the library does not cover. */
  indexed: string[];
  /** The longest question the API takes from this visitor, in characters, from ``/v1/allowance``; null until it answers. */
  questionLimit: number | null;
};

/** Join part numbers as "A", "A and B" or "A, B and C". */
function listParts(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** Send a question or stop its current request from one persistent control. */
export function Composer({ draft, onChange, onSubmit, onStop, onSettings, mode, running, inputRef, indexed, questionLimit }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const missing = unindexedParts(draft, indexed);
  const count = Array.from(draft).length;
  useEffect(() => {
    const input = inputRef.current;
    if (input) {
      // Measure from zero so the box fits its text; the CSS min-height sets the empty size (two lines, one on phones).
      input.style.height = "0px";
      input.style.height = `${input.scrollHeight}px`;
    }
  }, [draft, inputRef]);

  return (
    <div className="composer-area">
      <form className="composer" onSubmit={(event) => { event.preventDefault(); if (!running && draft.trim()) onSubmit(); }} ref={form}>
        <label className="sr-only" htmlFor="question">Question</label>
        <textarea
          id="question"
          ref={inputRef}
          value={draft}
          placeholder="Ask about a part or circuit…"
          aria-describedby={[questionLimit && "question-limit", missing.length && "missing-parts"].filter(Boolean).join(" ") || undefined}
          aria-keyshortcuts="/"
          onChange={(event) =>
            onChange(questionLimit ? Array.from(event.target.value).slice(0, questionLimit).join("") : event.target.value)
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              form.current?.requestSubmit();
            }
          }}
        />
        <div className="composer-tools">
          <button type="button" className="settings-button" onClick={onSettings} aria-haspopup="dialog">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
              <path d="M2 4h12M2 8h12M2 12h12" /><path d="M5 2v4M10 6v4M6 10v4" strokeWidth="2" />
            </svg>
            <span>{mode === "answer" ? "Question settings" : "Sources only"}</span>
          </button>
          <div className="composer-send">
            {questionLimit && (
              <span
                id="question-limit"
                title={`${count} of ${questionLimit} characters`}
                className="char-meter"
                data-near-limit={count >= questionLimit * .9}
              >
                <span className="sr-only">Question character limit used </span>{Math.round(count / questionLimit * 100)}%
              </span>
            )}
            {running
              ? (
                <button
                  type="button"
                  className="send-button"
                  aria-label="Stop response"
                  title="Stop (Esc)"
                  aria-keyshortcuts="Escape"
                  onClick={onStop}
                >
                  <span aria-hidden="true">■</span>
                </button>
              )
              : (
                <button
                  type="submit"
                  className="send-button"
                  aria-label={mode === "answer" ? "Send question" : "Retrieve sources"}
                  disabled={!draft.trim()}
                >
                  <span aria-hidden="true">↑</span>
                </button>
              )}
          </div>
        </div>
      </form>
      {missing.length > 0 && (
        <p className="missing-parts" id="missing-parts">
          {listParts(missing)} {missing.length > 1 ? "aren’t" : "isn’t"} in the library yet, so the answer will likely say the
          datasheets do not state it.
          {" "}
          You can still ask, or{" "}
          <a href={datasheetRequestHref(missing[0])} target="_blank" rel="noreferrer">
            request {missing.length > 1 ? "a datasheet" : "its datasheet"}
          </a>.
        </p>
      )}
    </div>
  );
}
