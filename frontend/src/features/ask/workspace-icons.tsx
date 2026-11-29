/** Line icons for the Ask workspace controls. */

type Name = "sidebar" | "evidence" | "appearance" | "expand" | "restore" | "new";

const paths: Record<Name, string> = {
  sidebar: "M3 5h14v10H3zM8 5v10",
  evidence: "M3 5h14v10H3zM12 5v10",
  appearance: "M4 7h12M4 13h12M7 5v4M13 11v4",
  expand: "M4 8V4h4m4 0h4v4m0 4v4h-4m-4 0H4v-4",
  restore: "M4 8h4V4m4 0v4h4m0 4h-4v4m-4 0v-4H4",
  new: "M10 4v12M4 10h12",
};

/** Render a decorative icon inside a labelled control. */
export function WorkspaceIcon({ name }: { name: Name }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
