/** Format common datasheet equations without inserting generated HTML. */

const symbols: Record<string, string> = {
  le: "≤", leq: "≤", ge: "≥", geq: "≥", approx: "≈", neq: "≠",
  times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓",
  mu: "µ", Omega: "Ω", ohm: "Ω", alpha: "α", beta: "β", tau: "τ", pi: "π",
  circ: "°", degree: "°", left: "", right: "",
  ",": " ", ";": " ", " ": " ", "!": "", quad: " ",
};

/** Draw subscripts, superscripts, and units. Keep unsupported equations readable as source text. */
export function InlineEquation({ source, original }: { source: string; original: string }) {
  const plain = source.replace(/\^\\circ\b|\\(?:text|mathrm)\{([^{}]*)\}|\\([A-Za-z]+|[,;! ])/g,
    (command, text: string | undefined, name: string | undefined) => {
      if (text !== undefined) return text;
      if (name === undefined) return "°";
      return Object.hasOwn(symbols, name) ? symbols[name] : command;
    });
  const pieces = plain.split(/([_^](?:\{[^{}]+\}|[\da-z+-]))/gi);
  if (pieces.some((piece, index) => index % 2 ? piece.includes("\\") : /[\\{}_^]/.test(piece))) {
    return <code>{original}</code>;
  }
  return <span className="inline-equation">{pieces.map((piece, index) => {
    if (index % 2 === 0) return piece;
    const Script = piece.startsWith("_") ? "sub" : "sup";
    return <Script key={index}>{piece.slice(1).replace(/^\{|\}$/g, "")}</Script>;
  })}</span>;
}
