/** Navigation shared by the public site routes. */

import Link from "next/link";
import { Brand } from "./brand";
import { repositoryUrl } from "@/lib/content/site";
import "./site-header.css";

/** Line icons in the shapes most sites use: a light bulb for examples, an open book for the library, sparkles for news. */
const icons = {
  examples: "M7.5 14.5h5M8.25 17h3.5M10 3a5 5 0 0 0-3 9c.6.5 1 1.2 1 2.5h4c0-1.3.4-2 1-2.5a5 5 0 0 0-3-9Z",
  library: "M10 6c-2-1.5-4.5-1.5-7-.5v10c2.5-1 5-1 7 .5m0-10c2-1.5 4.5-1.5 7-.5v10c-2.5-1-5-1-7 .5m0-10v10",
  whatsNew: "M9 3.5l1.4 3.9 3.9 1.4-3.9 1.4L9 14.1l-1.4-3.9-3.9-1.4 3.9-1.4ZM15 12.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6Z",
};

/** Draw one decorative nav icon; the link's own text names it. */
function NavIcon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

/** Keep the primary product entry point visible from public pages. */
export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="site-header-inner page-width">
        <Brand />
        <nav aria-label="Main navigation">
          <Link href="/#how-it-works" className="nav-examples"><NavIcon d={icons.examples} /><span>Examples</span></Link>
          <Link href="/library" prefetch={false}><NavIcon d={icons.library} /><span>Library</span></Link>
          <Link href="/whats-new" prefetch={false}><NavIcon d={icons.whatsNew} /><span>What’s new</span></Link>
          <a href={repositoryUrl} className="nav-github">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
              <path
                d={
                  "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-" +
                  "2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1." +
                  "87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02" +
                  ".08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1." +
                  "1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1." +
                  "93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
                }
              />
            </svg>
            <span>GitHub</span>
          </a>
        </nav>
        <Link href="/ask" className="button primary">Ask KiCraft</Link>
      </div>
    </header>
  );
}
