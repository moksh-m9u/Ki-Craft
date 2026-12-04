/** Format common datasheet equations without inserting generated HTML. */

import type { ReactNode } from "react";
import "./evidence.css";

const symbols: Record<string, string> = {
  le: "≤", leq: "≤", ge: "≥", geq: "≥", approx: "≈", neq: "≠",
  times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓",
  mu: "µ", Omega: "Ω", ohm: "Ω", circ: "°", degree: "°", left: "", right: "",
  // Greek letters datasheets use: θJA, ΔV, η for efficiency, ρ for duty cycle, ω, λ, σ, φ.
  alpha: "α", beta: "β", gamma: "γ", Gamma: "Γ", delta: "δ", Delta: "Δ", epsilon: "ε", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", Theta: "Θ", vartheta: "ϑ", kappa: "κ", lambda: "λ", Lambda: "Λ",
  nu: "ν", xi: "ξ", pi: "π", Pi: "Π", rho: "ρ", sigma: "σ", Sigma: "Σ", tau: "τ", upsilon: "υ",
  phi: "φ", varphi: "φ", Phi: "Φ", chi: "χ", psi: "ψ", Psi: "Ψ", omega: "ω",
  infty: "∞", to: "→", rightarrow: "→", sim: "∼", propto: "∝", partial: "∂", sqrt: "√",
  ",": " ", ";": " ", " ": " ", "!": "", quad: " ",
};

const FRACTION = "\\frac{";

/** Replace symbol commands and \text{...} with plain characters; other commands stay for the caller to reject. */
function plainSymbols(source: string): string {
  return source.replace(/\^\\circ\b|\\(?:text|mathrm)\{([^{}]*)\}|\\([A-Za-z]+|[,;! ])/g,
    (command, text: string | undefined, name: string | undefined) => {
      if (text !== undefined) return text;
      if (name === undefined) return "°";
      if (name === "frac") return command;
      return Object.hasOwn(symbols, name) ? symbols[name] : command;
    });
}

/** The text inside the braces that open at ``start``, and the index after them; undefined when they never close. */
function braced(text: string, start: number): [string, number] | undefined {
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    if (text[at] === "}" && --depth === 0) return [text.slice(start + 1, at), at + 1];
  }
  return undefined;
}

/** Subscripts and superscripts in text with no fraction; undefined when something unsupported is left. */
function scripts(text: string, key: string): ReactNode[] | undefined {
  const pieces = text.split(/([_^](?:\{[^{}]+\}|[\da-z+-]))/gi);
  if (pieces.some((piece, index) => index % 2 ? piece.includes("\\") : /[\\{}_^]/.test(piece))) return undefined;
  return pieces.map((piece, index) => {
    if (index % 2 === 0) return piece;
    const Script = piece.startsWith("_") ? "sub" : "sup";
    return <Script key={`${key}-${index}`}>{piece.slice(1).replace(/^\{|\}$/g, "")}</Script>;
  });
}

/** Draw ``text``, stacking each \frac{numerator}{denominator}; undefined when any part is unsupported. */
function draw(text: string, key = "eq"): ReactNode[] | undefined {
  const at = text.indexOf(FRACTION);
  if (at < 0) return scripts(text, key);
  const numerator = braced(text, at + FRACTION.length - 1);
  const denominator = numerator && text[numerator[1]] === "{" ? braced(text, numerator[1]) : undefined;
  if (!numerator || !denominator) return undefined;
  const before = scripts(text.slice(0, at), `${key}b`);
  const top = draw(numerator[0], `${key}n`);
  const bottom = draw(denominator[0], `${key}d`);
  const after = draw(text.slice(denominator[1]), `${key}a`);
  if (!before || !top || !bottom || !after) return undefined;
  return [
    ...before,
    <span className="equation-fraction" key={`${key}f`}><span>{top}</span><span>{bottom}</span></span>,
    ...after,
  ];
}

/**
 * Draw subscripts, superscripts, fractions and units. Keep unsupported equations readable as source text.
 *
 * ``display`` sets the equation on its own centred line, for ``$$...$$`` and ``\[...\]``.
 */
export function InlineEquation({ source, original, display = false }: { source: string; original: string; display?: boolean }) {
  const drawn = draw(plainSymbols(source));
  if (!drawn) return <code>{original}</code>;
  return <span className="inline-equation" data-display={display || undefined}>{drawn}</span>;
}
