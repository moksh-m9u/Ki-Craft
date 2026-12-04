/** One reusable view of a chunk's original content (text, figures, tables) in Ask and the library. */

"use client";

import { useState } from "react";
import { Tabs } from "@/components/tabs";
import type { ChunkContent as Content } from "@/lib/rag/types";
import { DatasheetTable } from "./datasheet-table";
import { FigureCard } from "./figure-card";
import "./evidence.css";

type Tab = "text" | "figures" | "tables";

/**
 * Show the chunk's original PDF text, figures, or extracted tables. The vision summary is
 * not shown: it is only what search matches against, not what the datasheet says.
 */
export function ChunkContent({ chunk }: { chunk: Content }) {
  const [active, setActive] = useState<Tab>("text");
  return (
    <div className="chunk-content">
      <Tabs<Tab>
        label="Chunk content"
        active={active}
        onChange={setActive}
        tabs={[
          { id: "text", label: "Original text" },
          { id: "figures", label: `Figures (${chunk.image_urls.length})` },
          { id: "tables", label: `Tables (${chunk.tables_html.length})` },
        ]}
      >
        {active === "text" && (chunk.raw_text
          ? <pre className="original-text" tabIndex={0}>{chunk.raw_text}</pre>
          : <p className="empty-state">No original text in this chunk.</p>)}
        {active === "figures" && (chunk.image_urls.length
          ? <div className="source-figures">
            {chunk.image_urls.map((url, index) => (
              <FigureCard key={url} path={url} label={`Figure ${index + 1}`} />
            ))}
          </div>
          : <p className="empty-state">No figures in this chunk.</p>)}
        {active === "tables" && (chunk.tables_html.length
          ? chunk.tables_html.map((table, index) => <DatasheetTable key={index} html={table} number={index + 1} />)
          : <p className="empty-state">No tables in this chunk.</p>)}
      </Tabs>
    </div>
  );
}
