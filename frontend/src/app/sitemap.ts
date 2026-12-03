/** Public destinations to advertise to search engines. */

import type { MetadataRoute } from "next";
import { launchLibrary } from "@/lib/content/parts";
import { getDocuments } from "@/lib/rag/server";
import { documentHref, publicOrigin } from "@/lib/content/site";

// Read the library when a crawler asks, so newly indexed documents are listed without a redeploy.
export const dynamic = "force-dynamic";

/** List the public pages and each indexed document at the configured production URLs. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = publicOrigin();
  if (!origin) return [];
  const ids = await getDocuments().then(({ items }) => items.map(({ id }) => id), () => launchLibrary);
  return ["/", "/library", "/whats-new", "/evaluation", ...ids.map((id) => documentHref(id))]
    .map((path) => ({ url: new URL(path, origin).href }));
}
