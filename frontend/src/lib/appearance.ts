/**
 * The site-wide appearance (theme, accent, text size), stored separately from questions and model
 * credentials; Ask and the evaluation page both use it.
 */

import { useEffect, useState } from "react";

export const themes = { dark: "Dark", light: "Light", system: "Match device" };
export const accents = { neutral: "Neutral", blue: "Blue", copper: "Copper" };
export const textSizes = { standard: "Standard", large: "Large", extra: "Extra large" };

export type Appearance = {
  theme: keyof typeof themes;
  accent: keyof typeof accents;
  textSize: keyof typeof textSizes;
};

export const defaultAppearance: Appearance = { theme: "dark", accent: "neutral", textSize: "standard" };
const key = "kicraft.ask.appearance";

/** Read saved preferences, accepting only options this version understands. */
function readAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved) return defaultAppearance;
    return {
      theme: Object.hasOwn(themes, saved.theme) ? saved.theme : defaultAppearance.theme,
      accent: Object.hasOwn(accents, saved.accent) ? saved.accent : defaultAppearance.accent,
      textSize: Object.hasOwn(textSizes, saved.textSize) ? saved.textSize : defaultAppearance.textSize,
    };
  } catch {
    return defaultAppearance;
  }
}

/** Save preferences locally when storage is available. */
function saveAppearance(appearance: Appearance): void {
  try {
    localStorage.setItem(key, JSON.stringify(appearance));
  } catch {
    // Appearance still applies in the current tab when storage is unavailable.
  }
}

/**
 * The visitor's appearance and a setter that also saves it. The first render uses the defaults,
 * as the server did, and the saved choice is read after mounting so hydration matches.
 */
export function useAppearance(): [Appearance, (value: Appearance) => void] {
  const [appearance, setAppearance] = useState(defaultAppearance);
  useEffect(() => setAppearance(readAppearance()), []);
  function change(value: Appearance): void {
    setAppearance(value);
    saveAppearance(value);
  }
  return [appearance, change];
}
