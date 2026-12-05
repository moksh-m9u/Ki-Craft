/** A small PDF badge naming a datasheet by its part, such as LM317, used where the chat names a document. */

import { documentName, useDocument } from "@/lib/documents";

/** The part name printed on a document, after a PDF file icon; the document id until the API's list arrives. */
export function DocumentBadge({ source }: { source: string }) {
  const name = documentName(useDocument(source), source);
  return (
    <span className="document-badge" title={`${name} datasheet (PDF)`}>
      <svg aria-hidden="true" width="12" height="14" viewBox="0 0 12 14" fill="none" stroke="currentColor"
        strokeWidth="1.2" strokeLinejoin="round">
        <path d="M1.5 1h6l3 3v9h-9z M7.5 1v3h3" />
      </svg>
      {name}
    </span>
  );
}
