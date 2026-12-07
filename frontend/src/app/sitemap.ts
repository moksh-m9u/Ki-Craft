/** Public destinations to advertise to search engines. */

import type { MetadataRoute } from "next";
import { publicOrigin } from "@/lib/content/site";

/** List the public pages at the configured production URLs; documents are PDFs, not pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = publicOrigin();
  if (!origin) return [];
  return ["/", "/library", "/whats-new", "/evaluation"]
    .map((path) => ({ url: new URL(path, origin).href }));
}
