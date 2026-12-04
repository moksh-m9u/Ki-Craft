/**
 * The original datasheet PDF in one scroll, with a cited chunk's regions highlighted.
 *
 * The PDF comes from ``pdf-store.ts``, downloaded once per browser (while the answer was being
 * written) and kept as an in-memory ``blob:`` URL, so pdf.js (through react-pdf) reads it without the network. Every page's size is read
 * from the file first, so the scroll has its final height before anything is drawn and
 * never shifts; a page is drawn on a canvas only when it comes near the visible area. When
 * a citation is selected, the same document stays open and the view glides to the chunk and
 * centres it (or the page most of it is on, when it is taller than the view) instead of
 * reopening; ``regions.ts`` works out that place and leaves page headers and footers unhighlighted.
 */

"use client";

import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { documentName, useDocument } from "@/lib/documents";
import { documentPdfSrc } from "@/lib/rag/paths";
import type { Region } from "@/lib/rag/types";
import { forgetPdf, usePdfFile } from "./pdf-store";
import { bodyRegions, focusOf, type Span } from "./regions";
import "./pdf-viewer.css";

// pdf.js parses PDFs in a web worker so the page stays responsive; the bundler serves this
// file from the installed pdfjs-dist, so the worker always matches the library's version.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

// Draw a page once it is within this distance of the visible area.
const drawAhead = "500px 0px";
// Width changes smaller than this (a scrollbar appearing) do not redraw the pages.
const widthStep = 16;
// Gap between pages, matching .pdf-page's margin in pdf-viewer.css.
const pageGap = 12;

// Space above the first page, matching .pdf-pages's top padding in pdf-viewer.css.
const pagesPadding = 14;
// Room kept around a passage that is too tall to centre, so its first line is not at the very edge.
const edgeRoom = 24;

/**
 * What to show: a cited chunk's regions. Each selection, even of the same citation again, passes a
 * new object, and every new object pans to the chunk and pulses its highlight again.
 */
export type PdfTarget = { key: string; regions: Region[] };

type Props = {
  /** The document id, such as ``lm317``. */
  source: string;
  /** The citation to scroll to and highlight; none shows the document from its first page. */
  target?: PdfTarget;
  /** A short note beside the document's name, such as that citations are still to come. */
  status?: ReactNode;
};

/** Show a whole PDF and glide to where most of the target sits whenever a target is given. */
export function PdfViewer({ source, target, status }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [aspects, setAspects] = useState<number[]>([]);
  const [failed, setFailed] = useState(false);
  /** Counts the pans, so the highlight pulses again each time. */
  const [visit, setVisit] = useState(0);
  const { file, failed: downloadFailed } = usePdfFile(source);
  const regions = useMemo(() => bodyRegions(target?.regions ?? []), [target]);
  const focus = useMemo(() => focusOf(regions), [regions]);
  const byPage = useMemo(() => {
    const pages = new Map<number, Region[]>();
    for (const region of regions) pages.set(region.page, [...(pages.get(region.page) ?? []), region]);
    return pages;
  }, [regions]);
  /** The target and width last panned to. */
  const pannedTo = useRef<{ target: PdfTarget; width: number } | null>(null);
  const info = useDocument(source);

  // Follow the panel's width in steps, so a scrollbar appearing does not redraw every page.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry.contentRect.width / widthStep) * widthStep;
      setWidth((current) => (Math.abs(next - current) >= widthStep ? next : current));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Page sizes are known before any page is drawn, so where the chunk sits can be computed. Its
  // span on its main page is centred in view, or its top shown first when it is taller than the
  // view. A new selection glides there; the first one, and the same one after the pane changes
  // width (pages grow or shrink, so the passage moves), jump.
  useEffect(() => {
    const element = scroller.current;
    const last = pannedTo.current;
    if (!element || !target || !focus || !aspects.length || !width) return;
    if (last?.target === target && last.width === width) return;
    /** Where a page starts in the scroll, in pixels. */
    const pageTop = (number: number): number => {
      let top = pagesPadding;
      for (let page = 1; page < number; page += 1) top += Math.round(width * aspects[page - 1]) + pageGap;
      return top;
    };
    const pixels = ({ startPage, top, endPage, bottom }: Span): [number, number] => [
      pageTop(startPage) + top * Math.round(width * aspects[startPage - 1]),
      pageTop(endPage) + bottom * Math.round(width * aspects[endPage - 1]),
    ];
    const view = element.clientHeight;
    const room = view - 2 * edgeRoom;
    // The whole passage if it fits, else the page holding most of it; centred, or from its top when taller than the view.
    const whole = pixels(focus.whole);
    const [top, bottom] = whole[1] - whole[0] <= room ? whole : pixels(focus.main);
    const scrollTop = bottom - top <= room ? (top + bottom - view) / 2 : top - edgeRoom;
    element.scrollTo({ top: Math.max(0, scrollTop), behavior: last && last.width === width ? "smooth" : "auto" });
    if (last?.target !== target) setVisit((count) => count + 1);
    pannedTo.current = { target, width };
  }, [target, focus, aspects, width]);

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        <p className="pdf-credit">
          <strong>{documentName(info, source)}</strong>
          {info?.maker && <span>{[info.maker, info.literature].filter(Boolean).join(" · ")}</span>}
        </p>
        {status}
        <div className="pdf-toolbar-end">
          <a className="pdf-open" href={documentPdfSrc(source)} target="_blank" rel="noreferrer" title="Open the PDF in a new tab">
            Open
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9 3h4v4M13 3 7.5 8.5M12 9.5V13H3V4h3.5" />
            </svg>
          </a>
        </div>
      </div>
      <div className="pdf-pages" ref={scroller}>
        {failed || downloadFailed ? (
          <p className="pdf-message">The PDF could not be loaded. The Text view still shows the passage.</p>
        ) : !file ? (
          <div className="pdf-skeleton" aria-label="Loading the PDF" />
        ) : (
          <Document
            file={file}
            // react-pdf suspends by default while it opens the file and each page. With no
            // Suspense boundary close by, React then hides the whole viewer and shows the loading
            // text every time a page scrolls into range: the flicker. Without suspense, a page
            // still loading is simply blank at its final size.
            suspense={false}
            loading={<div className="pdf-skeleton" aria-label="Opening the PDF" />}
            error={<span />}
            onLoadError={(error) => {
              console.error("The PDF could not be opened:", error);
              // A damaged saved copy would fail on every visit; the next open downloads it again.
              forgetPdf(source);
              setFailed(true);
            }}
            onLoadSuccess={async (pdf) => {
              const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, index) => pdf.getPage(index + 1)));
              setAspects(pages.map((page) => {
                const viewport = page.getViewport({ scale: 1 });
                return viewport.height / viewport.width;
              }));
            }}
          >
            {width > 0 && aspects.map((aspect, index) => (
              <PdfPage
                key={index + 1}
                number={index + 1}
                width={width}
                aspect={aspect}
                regions={byPage.get(index + 1)}
                highlightKey={`${target?.key}-${visit}`}
                root={scroller}
              />
            ))}
          </Document>
        )}
      </div>
    </div>
  );
}

type PageProps = {
  number: number;
  width: number;
  /** Height over width, read from the PDF. */
  aspect: number;
  regions?: Region[];
  /** Changes with each citation, so the boxes pulse again for a new one. */
  highlightKey?: string;
  root: RefObject<HTMLDivElement | null>;
};

/** One page at its exact size: blank until it nears the visible area, then drawn once, with its boxes. */
const PdfPage = memo(function PdfPage({ number, width, aspect, regions, highlightKey, root }: PageProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const height = Math.round(width * aspect);

  useEffect(() => {
    const element = frame.current;
    if (near || !element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setNear(true);
    }, { root: root.current, rootMargin: drawAhead });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, root]);

  return (
    <div className="pdf-page" ref={frame} style={{ height }}>
      {near && (
        <Page
          pageNumber={number}
          width={width}
          devicePixelRatio={Math.min(2, window.devicePixelRatio || 1)}
          renderTextLayer={false}
          renderAnnotationLayer={false}
          loading={null}
        />
      )}
      {regions?.map((region, index) => (
        <span
          key={`${highlightKey}-${index}`}
          className="pdf-highlight"
          style={{
            left: `${region.x0 * 100}%`,
            top: `${region.y0 * 100}%`,
            width: `${(region.x1 - region.x0) * 100}%`,
            height: `${(region.y1 - region.y0) * 100}%`,
          }}
          aria-hidden="true"
        />
      ))}
      <span className="pdf-page-number">{number}</span>
    </div>
  );
});
