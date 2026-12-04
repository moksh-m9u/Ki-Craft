/** Line icons for the Ask workspace controls. */

type Name = "sidebar" | "citations" | "appearance" | "expand" | "restore" | "new" | "copy" | "share" | "check";

const paths: Record<Name, string> = {
  sidebar: "M3 5h14v10H3zM8 5v10",
  citations: "M3 5h14v10H3zM12 5v10",
  appearance: "M4 7h12M4 13h12M7 5v4M13 11v4",
  expand: "M4 8V4h4m4 0h4v4m0 4v4h-4m-4 0H4v-4",
  restore: "M4 8h4V4m4 0v4h4m0 4h-4v4m-4 0v-4H4",
  new: "M10 4v12M4 10h12",
  copy: "M8 7.5h7.5V16H8zM12 7.5V4H4.5v8.5H8",
  share: "M10 12.5V3.5M6.5 7 10 3.5 13.5 7M5 10v6h10v-6",
  check: "M4.5 10.5l3.5 3.5 7.5-8",
};

/** Render a decorative icon inside a labelled control. */
export function WorkspaceIcon({ name }: { name: Name }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
