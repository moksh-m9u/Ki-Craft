/** Site-wide names and links (repository, documents, datasheet requests) and page metadata from the public origin. */

import type { Metadata } from "next";

export const siteName = "KiCraft";
export const repositoryUrl = "https://github.com/moksh-m9u/Ki-Craft";
export const siteDescription = "A PCB design copilot that answers from electronics datasheets. Check part specs, reference circuits, and the figures and tables behind each answer.";
/**
 * The link preview card: Home's closing KiCraft wordmark over its copper traces, at the
 * 1200 x 630 size chat apps and social sites expect. The wordmark is centred so square crops keep it.
 */
const shareImage = "/kicraft/share-card.jpg";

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
export function publicMetadata(path: string, title: string, description: string): Metadata {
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
        images: [{ url: shareImage, width: 1200, height: 630, alt: "The KiCraft wordmark over routed copper PCB traces, with the line Have a part number?" }],
      },
      twitter: { card: "summary_large_image", title: socialTitle, description, images: [shareImage] },
    }),
  };
}

/** Produce a frontend route from an ID listed by the document API. */
export function documentHref(id: string, page = 1): string {
  const path = `/library/${encodeURIComponent(id)}`;
  return page > 1 ? `${path}?page=${page}` : path;
}

/** Prefill a GitHub issue asking for a datasheet to be indexed, naming the part when it is known. */
export function datasheetRequestHref(part = ""): string {
  return `${repositoryUrl}/issues/new?${new URLSearchParams({
    title: `Datasheet request: ${part}`,
    body: `Part number: ${part}\nManufacturer:\nLink to the datasheet PDF:\nWhat you want to ask about it:\n`,
  })}`;
}
