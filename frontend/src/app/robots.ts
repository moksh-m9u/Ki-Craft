/** Search crawler policy for the public site. */

import type { MetadataRoute } from "next";
import { publicOrigin } from "@/lib/content/site";

/** Allow public pages to be crawled and publish the deployed sitemap URL. */
export default function robots(): MetadataRoute.Robots {
  const origin = publicOrigin();
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    ...(origin && { sitemap: new URL("/sitemap.xml", origin).href }),
  };
}
