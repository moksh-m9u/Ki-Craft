/** Public destinations to advertise to search engines. */

import type { MetadataRoute } from "next";
import { publicOrigin } from "@/lib/site";

/** List indexed pages at the configured production URLs. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = publicOrigin();
  if (!origin) return [];
  return ["/", "/library"].map((path) => ({ url: new URL(path, origin).href }));
}
