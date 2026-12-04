/** Render the answer's common Markdown blocks and turn known labels into controls. */

import { Fragment, type ReactNode } from "react";
import { InlineEquation } from "./inline-equation";
import "./evidence.css";

type Citation = (label: string) => ReactNode;
type FigureReference = (label: string) => { url: string; element: ReactNode } | undefined;

// Inline math is $...$ or \(...\); display math, set on its own line, is $$...$$ or \[...\].
const math = /^(?:\$(?!\s)([^$\n]+)\$|\\\(([^\n]+?)\\\))$/;
const displayMath = /^(?:\$\$([^$\n]+?)\$\$|\\\[([^\n]+?)\\\])$/;
const inlineMarkup = /(`[^`\n]+`|\$\$[^$\n]+?\$\$|\\\[[^\n]+?\\\]|\*\*[^*\n]+\*\*|\*[^*\n]+\*|(?<!\\)\$(?![\s$])[^$\n]+?(?<!\s)\$(?![\d$])|\\\([^\n]+?\\\)|\[[^\[\]\n]{1,80}\])/g;
const heading = /^#{1,6}\s+/;
const bullet = /^\s*[-*+]\s+/;
const numbered = /^\s*\d+[.)]\s+/;
const quote = /^\s*>\s?/;

function inline(text: string, cite?: Citation): ReactNode {
  return text.split(inlineMarkup).map((part, index) => {
    // The capturing group puts recognized markup in every odd entry.
    if (index % 2 === 0) return part;
    if (part.startsWith("`")) {
      // Models sometimes put a formula in backticks (`$\frac{R_B}{R_A}$`); a span that is exactly one formula is math, not code.
      const inner = part.slice(1, -1).trim();
      const shownInside = displayMath.exec(inner);
      if (shownInside) return <InlineEquation key={index} source={(shownInside[1] ?? shownInside[2]).trim()} original={inner} display />;
      const wrapped = math.exec(inner);
      if (wrapped) return <InlineEquation key={index} source={wrapped[1] ?? wrapped[2]} original={inner} />;
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**")) return <strong key={index}>{inline(part.slice(2, -2), cite)}</strong>;
    if (part.startsWith("*")) return <em key={index}>{inline(part.slice(1, -1), cite)}</em>;
    const shown = displayMath.exec(part);
    if (shown) return <InlineEquation key={index} source={(shown[1] ?? shown[2]).trim()} original={part} display />;
    const equation = math.exec(part);
    if (equation) return <InlineEquation key={index} source={equation[1] ?? equation[2]} original={part} />;
    if (!cite) return part;
    const tokens = part.slice(1, -1).split(/([,;]\s*)/);
    const links = tokens.map((token) => {
      const label = /^(IMG|C)(\d+)$/i.exec(token.trim());
      return label ? cite(label[1].toUpperCase() + Number(label[2])) : null;
    });
    if (links.every((value) => value === null)) return part;
    return <span className="citation-group" key={index}>
      {links.map((value, item) => <Fragment key={item}>{value ?? tokens[item]}</Fragment>)}
    </span>;
  });
}

function blockLines(text: string): string[][] {
  const blocks: string[][] = [];
  let current: string[] | undefined;
  let previous: RegExp | undefined;

  for (const line of text.split("\n")) {
    if (!line.trim()) {
      current = undefined;
      continue;
    }
    const kind = [heading, bullet, numbered, quote].find((pattern) => pattern.test(line));
    if (!current || kind !== previous || kind === heading) {
      current = [];
      blocks.push(current);
    }
    current.push(line);
    previous = kind;
  }

  return blocks;
}

/** Collect figures while formatting one passage so code and equations stay literal. */
function illustrated(render: (link?: Citation) => ReactNode, cite?: Citation, figure?: Citation): ReactNode {
  if (!figure) return render(cite);
  const images = new Map<string, ReactNode>();
  const content = render((label) => {
    if (label.startsWith("IMG") && !images.has(label)) {
      const image = figure(label);
      if (image) images.set(label, image);
    }
    return cite?.(label) ?? null;
  });
  return <>{content}{Array.from(images, ([label, image]) => <Fragment key={label}>{image}</Fragment>)}</>;
}

function block(lines: string[], index: number, cite?: Citation, figure?: Citation): ReactNode {
  const first = lines[0];
  if (bullet.test(first) || numbered.test(first)) {
    const List = numbered.test(first) ? "ol" : "ul";
    const marker = List === "ol" ? numbered : bullet;
    return <List key={index}>{lines.map((line, row) => <li key={row}>
      {illustrated((link) => inline(line.replace(marker, ""), link), cite, figure)}
    </li>)}</List>;
  }
  return <Fragment key={index}>{illustrated((link) => {
    if (heading.test(first)) return <h3>{inline(first.replace(heading, ""), link)}</h3>;
    if (quote.test(first)) return <blockquote>{inline(lines.map((line) => line.replace(quote, "")).join("\n"), link)}</blockquote>;
    const splitRow = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    if (lines.length > 1 && first.includes("|") && splitRow(lines[1]).every((cell) => /^:?-{3,}:?$/.test(cell))) {
      return <div className="table-scroll"><table>
        <thead><tr>{splitRow(first).map((cell, column) => <th key={column} scope="col">{inline(cell, link)}</th>)}</tr></thead>
        <tbody>
          {lines.slice(2).map((line, row) => (
            <tr key={row}>{splitRow(line).map((cell, column) => <td key={column}>{inline(cell, link)}</td>)}</tr>
          ))}
        </tbody>
      </table></div>;
    }
    return <p>{inline(lines.join("\n"), link)}</p>;
  }, cite, figure)}</Fragment>;
}

/** Draw formatted text without inserting HTML from a datasheet or the model. */
export function RichText({ text, cite, figure }: { text: string; cite?: Citation; figure?: FigureReference }) {
  const pieces = text.replace(/\r\n?/g, "\n").split(/^```[^\n]*(?:\n|$)/m);
  const shown = new Set<string>();
  const firstMention = figure && ((label: string) => {
    const image = figure(label);
    if (!image || shown.has(image.url)) return undefined;
    shown.add(image.url);
    return image.element;
  });
  return (
    <div className="rich-text">
      {pieces.map((piece, index) => index % 2
        ? <pre key={index}><code>{piece.trimEnd()}</code></pre>
        : <Fragment key={index}>{blockLines(piece).map((lines, row) => block(lines, row, cite, firstMention))}</Fragment>
      )}
    </div>
  );
}
