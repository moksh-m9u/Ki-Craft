/** Build page metadata from the public origin selected for deployment. */

import type { Metadata } from "next";

export const siteName = "KiCraft";
export const siteDescription = "A PCB design copilot that answers from electronics datasheets. Check part specs, reference circuits, and the figures and tables behind each answer.";
const shareImage = "/kicraft/feather-poster.png";

/** Use a configured origin for canonical URLs, social cards, and sitemap entries. */
export function publicOrigin(): URL | undefined {
  if (!process.env.SITE_URL) return undefined;
  try {
    const url = new URL(process.env.SITE_URL);
    if (url.protocol === "https:" || url.protocol === "http:") return new URL(url.origin);
  } catch {
    return undefined;
  }
}

/** Return the metadata shared by crawlable KiCraft pages. */
export function publicMetadata(path: "/" | "/library", title: string, description: string): Metadata {
  const origin = publicOrigin();
  const socialTitle = path === "/" ? title : `${title} | ${siteName}`;
  return {
    title: path === "/" ? { absolute: title } : title,
    description,
    ...(origin && {
      alternates: { canonical: path },
      openGraph: {
        title: socialTitle,
        description,
        url: path,
        siteName,
        type: "website",
        images: [{ url: shareImage, width: 617, height: 547, alt: "Adafruit Feather RP2040 assembly rendered from its board design" }],
      },
      twitter: { card: "summary", title: socialTitle, description, images: [shareImage] },
    }),
  };
}

/** Produce a frontend route from an ID listed by the document API. */
export function documentHref(id: string, page = 1): string {
  const path = `/library/${encodeURIComponent(id)}`;
  return page > 1 ? `${path}?page=${page}` : path;
}
