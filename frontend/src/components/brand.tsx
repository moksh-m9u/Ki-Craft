/** The KiCraft logo links back to the product homepage. */

import Link from "next/link";

/** Display the shared brand lockup. */
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="brand" aria-label="KiCraft home">
      {compact
        ? <img src="/kicraft/kicraft-mark.svg" alt="" width="28" height="28" />
        : <img src="/kicraft/kicraft-dark.svg" alt="" width="132" height="41" />}
    </Link>
  );
}
