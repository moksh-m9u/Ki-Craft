/** Header for the public site. The Ask workspace owns its separate shell. */

import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";

/** Frame public content with the site navigation. */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1}>{children}</main>
    </>
  );
}
