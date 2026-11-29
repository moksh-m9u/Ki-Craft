/** Navigation shared by the public site routes. */

import Link from "next/link";
import { Brand } from "./brand";

/** Keep the primary product entry point visible from public pages. */
export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="site-header-inner page-width">
        <Brand />
        <nav aria-label="Main navigation">
          <Link href="/#how-it-works">Examples</Link>
          <Link href="/library" prefetch={false}>Library</Link>
        </nav>
        <Link href="/ask" className="button primary">Try Now</Link>
      </div>
    </header>
  );
}
