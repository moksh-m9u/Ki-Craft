/** Rebuild extracted datasheet tables as text, keeping headers and cell spans. */

"use client";

import { useEffect, useState } from "react";
import "./evidence.css";

type Row = {
  header: boolean;
  cells: { text: string; header: boolean; colSpan: number; rowSpan: number }[];
};
type Table = { caption: string | null; rows: Row[] };

function readTables(html: string): { tables: Table[]; text: string } {
  const template = document.createElement("template");
  // The original markup stays in an inert template. Only text and cell spans leave it.
  template.innerHTML = html;
  const tables = Array.from(template.content.querySelectorAll("table"), (table) => ({
    caption: table.caption?.textContent || null,
    rows: Array.from(table.rows, (row) => ({
      header: row.parentElement?.tagName === "THEAD",
      cells: Array.from(row.cells, (cell) => ({
        header: cell.tagName === "TH",
        text: cell.textContent?.trim() || "",
        colSpan: cell.colSpan,
        rowSpan: cell.rowSpan,
      })),
    })),
  }));
  return { tables, text: template.content.textContent?.trim() || "" };
}

/** Render one table export with a text fallback for unusual extraction output. */
export function DatasheetTable({ html, number }: { html: string; number: number }) {
  const [content, setContent] = useState<ReturnType<typeof readTables> | null>(null);
  useEffect(() => setContent(readTables(html)), [html]);

  return (
    <section className="datasheet-table">
      <h4>Table {number}</h4>
      {content?.tables.length ? content.tables.map(({ caption, rows }, index) => (
        <div className="table-scroll" key={index} tabIndex={0} aria-label={caption || `Table ${number}`}>
          <table>
            {caption && <caption>{caption}</caption>}
            {rows.some((row) => row.header) && <thead>{rows.filter((row) => row.header).map(drawRow)}</thead>}
            <tbody>{rows.filter((row) => !row.header).map(drawRow)}</tbody>
          </table>
        </div>
      )) : <p className="table-fallback">{content ? content.text || "No readable table content." : "Loading table…"}</p>}
    </section>
  );
}

function drawRow(row: Row, index: number) {
  return <tr key={index}>{row.cells.map(({ text, header, colSpan, rowSpan }, column) => {
    const Cell = header ? "th" : "td";
    return <Cell key={column} colSpan={colSpan} rowSpan={rowSpan}>{text}</Cell>;
  })}</tr>;
}
