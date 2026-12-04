/**
 * Which of a chunk's regions to highlight, and where on the PDF the chunk mostly sits.
 *
 * A chunk can start or end with a page's running header or footer ("Product Folder Links",
 * "Submit Documentation Feedback", the copyright line): the parser left them in, and a chunk
 * that crosses a page break picks them up. Highlighting them, or scrolling to them, shows the
 * wrong place, so regions entirely inside the page's top or bottom band are left out, unless
 * nothing else is left. The Citations pane then centres the whole chunk when it fits in view,
 * and otherwise the page where most of its area is, never just its first region.
 */

import type { Region } from "@/lib/rag/types";

// Measured on the stored datasheets: running headers end above 8.5% of the page height and
// footers start below 92.5%; section titles and body text start at about 9% and end higher.
const headerBand = 0.085;
const footerBand = 0.925;

/** The regions that are not a running header or footer; all of them if every one is. */
export function bodyRegions(regions: Region[]): Region[] {
  const body = regions.filter((region) => region.y1 > headerBand && region.y0 < footerBand);
  return body.length ? body : regions;
}

/** A vertical stretch of the PDF: from ``top`` on ``startPage`` to ``bottom`` on ``endPage``, as fractions of each page. */
export type Span = { startPage: number; top: number; endPage: number; bottom: number };

/**
 * Where to look for the regions: ``whole`` covers all of them, across pages; ``main`` covers only
 * the page with the largest share of their area. ``null`` without regions.
 */
export function focusOf(regions: Region[]): { whole: Span; main: Span } | null {
  if (!regions.length) return null;
  const area = new Map<number, number>();
  for (const { page, x0, y0, x1, y1 } of regions) area.set(page, (area.get(page) ?? 0) + (x1 - x0) * (y1 - y0));
  const page = [...area].sort((a, b) => b[1] - a[1])[0][0];
  const onPage = regions.filter((region) => region.page === page);
  const pages = regions.map((region) => region.page);
  const startPage = Math.min(...pages);
  const endPage = Math.max(...pages);
  return {
    whole: {
      startPage,
      top: Math.min(...regions.filter((r) => r.page === startPage).map((r) => r.y0)),
      endPage,
      bottom: Math.max(...regions.filter((r) => r.page === endPage).map((r) => r.y1)),
    },
    main: { startPage: page, top: Math.min(...onPage.map((r) => r.y0)), endPage: page, bottom: Math.max(...onPage.map((r) => r.y1)) },
  };
}
