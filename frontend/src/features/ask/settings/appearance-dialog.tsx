/** Preview and save the Ask workspace's appearance. */

"use client";

import { useEffect, useRef } from "react";
import { accents, defaultAppearance, textSizes, themes, type Appearance } from "@/lib/appearance";

type Props = { value: Appearance; onChange: (value: Appearance) => void; onClose: () => void };

/** Apply theme, accent, and reading size as each control changes. */
export function AppearanceDialog({ value, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => { current?.close(); };
  }, []);

  return (
    <dialog ref={dialog} className="settings-dialog appearance-dialog" aria-labelledby="appearance-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header>
        <h2 id="appearance-title">Appearance</h2>
      </header>
      <div className="settings-fields">
        <label>Theme
          <select
            name="theme"
            value={value.theme}
            onChange={(event) => onChange({ ...value, theme: event.target.value as Appearance["theme"] })}
          >
            {Object.entries(themes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
        <label>Accent
          <select
            name="accent"
            value={value.accent}
            onChange={(event) => onChange({ ...value, accent: event.target.value as Appearance["accent"] })}
          >
            {Object.entries(accents).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
        <label>Reading size
          <select
            name="textSize"
            value={value.textSize}
            onChange={(event) => onChange({ ...value, textSize: event.target.value as Appearance["textSize"] })}
          >
            {Object.entries(textSizes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
      </div>
      <footer>
        <button type="button" className="button" onClick={() => onChange(defaultAppearance)}>Reset to defaults</button>
        <button type="button" className="button primary" onClick={onClose}>Done</button>
      </footer>
    </dialog>
  );
}
