/** A useful navigation point for an unknown frontend route. */

import Link from "next/link";

/** Offer a path back to the library from a missing page. */
export default function NotFound() {
  return (
    <main id="main" className="page-width" style={{ paddingBlock: "6rem" }}>
      <h1>Page not found</h1>
      <p>This page or document may have moved.</p>
      <Link href="/library" className="button primary">Open the library</Link>
    </main>
  );
}
