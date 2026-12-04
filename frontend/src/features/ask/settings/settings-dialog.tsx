/** Edit retrieval limits and select a model from the backend's catalogue. */

"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getProviders } from "@/lib/rag/client";
import type { ModelSettings, Provider, QuestionCaps } from "@/lib/rag/types";
import type { Mode, Settings } from "../chat/use-conversation";

function ModelFields({ saved }: { saved?: ModelSettings }) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerId, setProviderId] = useState(saved?.provider || "");
  const [modelId, setModelId] = useState(saved?.model || "");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getProviders(controller.signal).then((result) => {
      if (!controller.signal.aborted) setProviders(result);
    }).catch(() => {
      if (!controller.signal.aborted) setProviders([]);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt]);

  if (loading) return <p className="empty-state" role="status">Loading models…</p>;
  if (!providers.length) {
    return <div className="settings-error">
      <p className="inline-error" role="alert">The model catalogue is unavailable.</p>
      <button className="button" type="button" onClick={() => { setLoading(true); setAttempt((number) => number + 1); }}>Retry</button>
    </div>;
  }
  const provider = providers.find(({ id }) => id === providerId) ?? providers[0];
  const model = provider.models.find(({ id }) => id === modelId) ?? provider.models[0];
  if (!model) return <p className="inline-error">This provider has no models available.</p>;
  return (
    <div className="model-fields">
      <div className="settings-grid">
        <label>Provider
          <select name="provider" value={provider.id} onChange={(event) => { setProviderId(event.target.value); setModelId(""); }}>
            {providers.map(({ id, display_name }) => <option key={id} value={id}>{display_name}</option>)}
          </select>
        </label>
        <label>Model
          <select name="model" value={model.id} onChange={(event) => setModelId(event.target.value)}>
            {provider.models.map(({ id, display_name }) => <option key={id} value={id}>{display_name}</option>)}
          </select>
        </label>
      </div>
      {!model.supports_vision && <p className="empty-state">This model receives chunk text and tables.</p>}
      <label>Provider API key
        <input name="api_key" type="password" autoComplete="off" required defaultValue={saved?.api_key} />
        <small>Kept in this workspace until you leave it or switch to the server model.</small>
      </label>
      <div className="settings-grid">
        {model.accepts_temperature && <label>Temperature
          <input name="temperature" type="number" min={0} max={2} step={0.1} required defaultValue={saved?.temperature ?? 0} />
        </label>}
        <label>Max output tokens
          <input
            name="max_tokens"
            type="number"
            min={1}
            max={8192}
            placeholder={String(model.default_max_tokens)}
            defaultValue={saved?.max_tokens}
          />
          <small>Leave blank for the selected model’s default.</small>
        </label>
      </div>
    </div>
  );
}

type Props = {
  value: Settings;
  onSave: (value: Settings) => void;
  onClose: () => void;
  /** A visitor who is not signed in: smaller questions, and never their own key. */
  guest: boolean;
  /** The most KiCraft's model answers with for this visitor, from ``/v1/allowance``; null until it answers. */
  caps: QuestionCaps | null;
};

/**
 * The request model's own bounds (``top_k`` and ``max_images`` in api/schemas.py), which a member's own
 * key and retrieval alone may use. KiCraft's model takes less, as ``caps`` says; until the allowance
 * is known these bounds are offered, and the API refuses a larger question with 422.
 */
const requestLimits = { chunks: 30, images: 50 };

/** Open native dialog controls for one workspace's question settings. */
export function SettingsDialog({ value, onSave, onClose, guest, caps }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(value.mode);
  const [custom, setCustom] = useState(Boolean(value.llm) && !guest);
  const [message, setMessage] = useState("");
  const ownKey = custom && mode === "answer";
  const serverKeyLimits = caps ? { chunks: caps.max_top_k, images: caps.max_images } : requestLimits;
  const maxChunks = ownKey || mode === "retrieve" ? requestLimits.chunks : serverKeyLimits.chunks;

  useEffect(() => {
    const current = dialog.current;
    if (current && !current.open) current.showModal();
    return () => { current?.close(); };
  }, []);

  function save(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const provider = String(fields.get("provider") || "");
    const model = String(fields.get("model") || "");
    const apiKey = String(fields.get("api_key") || "").trim();
    if (custom && mode === "answer" && (!provider || !model || !apiKey)) {
      setMessage("Choose a provider and model, then enter its API key.");
      return;
    }
    const temperature = fields.get("temperature");
    const maxTokens = fields.get("max_tokens");
    const llm = custom && mode === "answer" ? {
      provider, model, api_key: apiKey,
      ...(temperature && { temperature: Number(temperature) }),
      ...(maxTokens && { max_tokens: Number(maxTokens) }),
    } : custom ? value.llm : undefined;
    onSave({
      mode,
      topK: Number(fields.get("top_k")),
      maxImages: mode === "answer" ? Number(fields.get("max_images")) : value.maxImages,
      llm,
    });
  }

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby="settings-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form onSubmit={save}>
        <header>
          <h2 id="settings-title">Question settings</h2>
          <button type="button" className="button icon-button" aria-label="Close settings" onClick={onClose}>×</button>
        </header>
        <div className="settings-fields">
          <label>Mode
            <select value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
              <option value="answer">Answer with sources</option>
              <option value="retrieve">Retrieve sources only</option>
            </select>
          </label>
          <div className="settings-grid">
            <label>Retrieved chunks
              <input name="top_k" type="number" min={1} max={maxChunks} required defaultValue={value.topK} />
              <small>Up to {maxChunks}.</small>
            </label>
            <label>Max images
              <input
                name="max_images"
                type="number"
                min={ownKey ? 0 : 1}
                max={ownKey ? requestLimits.images : serverKeyLimits.images}
                required
                defaultValue={value.maxImages}
                disabled={mode === "retrieve"}
              />
              <small>
                {ownKey
                  ? "0 sends all available figures."
                  : `1 to ${serverKeyLimits.images} with KiCraft's model${guest ? "; sign in for more." : "; more with your own."}`}
              </small>
            </label>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={custom}
              onChange={(event) => {
                setCustom(event.target.checked);
                setMessage("");
              }}
              disabled={mode === "retrieve" || guest}
            />
            {guest ? "Use my own model (sign in first)" : "Use my own model"}
          </label>
          {custom && mode === "answer" && <ModelFields saved={value.llm} />}
          {message && <p className="inline-error" role="alert">{message}</p>}
        </div>
        <footer>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button className="button primary" type="submit">Apply settings</button>
        </footer>
      </form>
    </dialog>
  );
}
