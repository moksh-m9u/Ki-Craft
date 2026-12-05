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
 *
 * Each drawn page also carries pdf.js's text layer (transparent text over the drawing), so text
 * can be selected and copied. The toolbar zooms (as does Ctrl or Cmd with the wheel, or a pinch),
 * and a hand button switches a drag from selecting text to moving the page.
 */

"use client";

import {
  memo, useEffect, useMemo, useRef, useState,
  type PointerEvent, type ReactNode, type RefObject,
} from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { documentName, useDocument } from "@/lib/documents";
import { documentPdfSrc } from "@/lib/rag/paths";
import type { Region } from "@/lib/rag/types";
import { forgetPdf, usePdfFile } from "./pdf-store";
import { bodyRegions, focusOf, type Span } from "./regions";
import "react-pdf/dist/Page/TextLayer.css";
import "./pdf-viewer.css";

// pdf.js parses PDFs in a web worker so the page stays responsive; the bundler serves this
// file from the installed pdfjs-dist, so the worker always matches the library's version.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

// Draw a page once it is within this distance of the visible area, and drop its drawing beyond the second.
const drawAhead = "600px 0px";
const keepAround = "2000px 0px";
// Room kept around a passage that is too tall to centre, so its first line is not at the very edge.
const edgeRoom = 24;
// How long the width or zoom must stay still before the pages are drawn again at the new size.
const settleMs = 160;
// Zoom limits and steps; 1 fits the page to the pane's width.
const minZoom = 0.5;
const maxZoom = 3;
const zoomStep = 1.25;
// The largest wheel step counted at once when zooming with Ctrl and the wheel or a pinch.
const wheelCap = 60;
// The widest canvas drawn, in device pixels, so a zoomed page cannot exhaust the GPU's memory.
const maxCanvasWidth = 3200;

/** A point on a page, as fractions of its width and height, and where in the view it should stay. */
type Anchor = { page: number; fx: number; fy: number; vx: number; vy: number };

/** Clamp the zoom into its limits, rounded so the percentage reads cleanly. */
function clampZoom(value: number): number {
  return Math.round(Math.min(maxZoom, Math.max(minZoom, value)) * 100) / 100;
}

/** The page frames in the scroll, in page order. */
function pageFrames(scroller: HTMLElement): HTMLElement[] {
  return [...scroller.querySelectorAll<HTMLElement>(".pdf-page")];
}

/** The page point under ``(vx, vy)``, a position inside the visible area; null before pages exist. */
function anchorAt(scroller: HTMLElement, vx: number, vy: number): Anchor | null {
  const frames = pageFrames(scroller);
  if (!frames.length) return null;
  const y = scroller.scrollTop + vy;
  // The last page starting above the point; a point in the gap below a page stays with that page.
  let index = 0;
  while (index + 1 < frames.length && frames[index + 1].offsetTop <= y) index += 1;
  const frame = frames[index];
  return {
    page: index,
    fx: (scroller.scrollLeft + vx - frame.offsetLeft) / frame.offsetWidth,
    fy: (y - frame.offsetTop) / frame.offsetHeight,
    vx,
    vy,
  };
}

/** Scroll so the anchored page point is back where it was in the view, after pages changed size. */
function restore(scroller: HTMLElement, anchor: Anchor): void {
  const frame = pageFrames(scroller)[anchor.page];
  if (!frame) return;
  scroller.scrollTo({
    left: frame.offsetLeft + anchor.fx * frame.offsetWidth - anchor.vx,
    top: frame.offsetTop + anchor.fy * frame.offsetHeight - anchor.vy,
    behavior: "auto",
  });
}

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

/**
 * Show a whole PDF and glide to where most of the target sits whenever a target is given.
 *
 * Sizes work in two steps so resizing and zooming stay smooth. The page width is one CSS variable,
 * ``--page-px`` on the scroll, which this component sets by hand on every frame of a resize or
 * zoom: every page frame sizes itself from it and its drawing is stretched by CSS to fit, so a
 * frame costs one layout and no React render of the 40-odd pages. Only once the width has stayed
 * still for ``settleMs`` are the pages drawn again at that size (``drawWidth``), and each page
 * keeps its old drawing until the new one is ready, so nothing goes blank. Highlights are placed
 * in fractions of the page frame, so they stay on their passage.
 */
export function PdfViewer({ source, target, status }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  /** Shown in the toolbar; the layout reads ``zoomRef``, which changes first. */
  const [zoom, setZoom] = useState(1);
  const [drawWidth, setDrawWidth] = useState(0);
  const [hand, setHand] = useState(false);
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
  /** The target last panned to. */
  const pannedTo = useRef<PdfTarget | null>(null);
  /** The width the pages may fill at 100% (the scroll's content width), and the zoom. */
  const available = useRef(0);
  const zoomRef = useRef(1);
  /** The width last drawn, and the timer that will draw the next one once the size settles. */
  const drawn = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const info = useDocument(source);
  /** The page frames exist, so where a passage sits can be read from them. */
  const ready = drawWidth > 0 && aspects.length > 0;

  /**
   * Size the pages for the current width and zoom, keep ``anchor`` where it was in the view, and
   * schedule the pages to be drawn again at the new size. Runs outside React, once per frame at most.
   */
  function layOut(anchor: Anchor | null): void {
    const element = scroller.current;
    if (!element) return;
    const width = Math.round(available.current * zoomRef.current);
    if (!width) return;
    element.style.setProperty("--page-px", String(width));
    if (anchor) restore(element, anchor);
    clearTimeout(settle.current);
    const draw = () => { drawn.current = width; setDrawWidth(width); };
    // The first size is drawn at once; later ones wait until the resize or zoom stops.
    if (!drawn.current) return draw();
    // Until then the text layers leave the layout (pdf-viewer.css): ``--page-px`` is inherited, so
    // each change would otherwise restyle every one of their hundreds of invisible words, which
    // costs more than the rest of the frame. Text cannot be selected mid-drag anyway.
    element.dataset.sizing = "";
    settle.current = setTimeout(() => {
      delete element.dataset.sizing;
      if (width !== drawn.current) draw();
    }, settleMs);
  }

  // Follow the pane's width on every frame of a drag, keeping the middle of the view on the same spot of the same page.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const anchor = anchorAt(element, element.clientWidth / 2, element.clientHeight / 2);
      available.current = entry.contentRect.width;
      layOut(anchor);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      clearTimeout(settle.current);
    };
  }, []);

  /** Change the zoom, keeping the page point at ``(vx, vy)`` in the view (the middle by default) where it is. */
  function zoomTo(next: number, vx?: number, vy?: number): void {
    const element = scroller.current;
    const value = clampZoom(next);
    if (!element || value === zoomRef.current) return;
    const anchor = anchorAt(element, vx ?? element.clientWidth / 2, vy ?? element.clientHeight / 2);
    zoomRef.current = value;
    layOut(anchor);
    setZoom(value);
  }

  // Ctrl or Cmd with the wheel, and a trackpad pinch (which browsers report as Ctrl and the wheel),
  // zoom around the pointer instead of zooming the whole site. React's wheel handler cannot
  // cancel the browser's zoom, since it listens passively, so this listener is added by hand. A
  // pinch sends several events a frame, so their steps are added up and applied once per frame.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let pending: { step: number; x: number; y: number } | null = null;
    let request = 0;
    const wheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      // A mouse wheel sends few large steps; capping each one keeps a wheel notch near 25%.
      const step = Math.max(-wheelCap, Math.min(wheelCap, event.deltaY));
      pending = { step: (pending?.step ?? 0) + step, x: event.clientX - box.left, y: event.clientY - box.top };
      request ||= requestAnimationFrame(() => {
        request = 0;
        if (!pending) return;
        const { step: total, x, y } = pending;
        pending = null;
        zoomTo(zoomRef.current * Math.exp(-total * 0.005), x, y);
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", wheel);
      cancelAnimationFrame(request);
    };
  }, []);

  // Drag the pages to pan them while the hand is chosen; otherwise a drag selects text.
  const panning = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null);
  function startPan(event: PointerEvent<HTMLDivElement>): void {
    if (!hand || event.button !== 0) return;
    const element = event.currentTarget;
    panning.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
    element.setPointerCapture(event.pointerId);
    element.dataset.panning = "";
  }
  function pan(event: PointerEvent<HTMLDivElement>): void {
    const current = panning.current;
    if (!current || current.pointer !== event.pointerId) return;
    event.currentTarget.scrollTo({ left: current.left - (event.clientX - current.x), top: current.top - (event.clientY - current.y) });
  }
  function endPan(event: PointerEvent<HTMLDivElement>): void {
    if (panning.current?.pointer !== event.pointerId) return;
    panning.current = null;
    delete event.currentTarget.dataset.panning;
  }

  // Page sizes are known before any page is drawn, so where the chunk sits can be read from the
  // page frames. Its span on its main page is centred in view, or its top shown first when it is
  // taller than the view; when the page is wider than the view, the passage is centred sideways
  // too. A new selection glides there; the first one jumps. A later resize or zoom keeps the view
  // on the same spot (the anchor above) instead of panning again.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !target || !focus || !ready || pannedTo.current === target) return;
    const frames = pageFrames(element);
    const pixels = ({ startPage, top, endPage, bottom }: Span): [number, number] => [
      frames[startPage - 1].offsetTop + top * frames[startPage - 1].offsetHeight,
      frames[endPage - 1].offsetTop + bottom * frames[endPage - 1].offsetHeight,
    ];
    if (!frames[focus.whole.endPage - 1]) return;
    const view = element.clientHeight;
    const room = view - 2 * edgeRoom;
    // The whole passage if it fits, else the page holding most of it; centred, or from its top when taller than the view.
    const whole = pixels(focus.whole);
    const [top, bottom] = whole[1] - whole[0] <= room ? whole : pixels(focus.main);
    const scrollTop = bottom - top <= room ? (top + bottom - view) / 2 : top - edgeRoom;
    const main = frames[focus.main.startPage - 1];
    const onMain = regions.filter((region) => region.page === focus.main.startPage);
    const middle = (Math.min(...onMain.map((r) => r.x0)) + Math.max(...onMain.map((r) => r.x1))) / 2;
    const scrollLeft = main.offsetLeft + middle * main.offsetWidth - element.clientWidth / 2;
    element.scrollTo({ top: Math.max(0, scrollTop), left: Math.max(0, scrollLeft), behavior: pannedTo.current ? "smooth" : "auto" });
    setVisit((count) => count + 1);
    pannedTo.current = target;
  }, [target, focus, regions, ready]);

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        <p className="pdf-credit">
          <strong>{documentName(info, source)}</strong>
          {info?.maker && <span>{[info.maker, info.literature].filter(Boolean).join(" · ")}</span>}
        </p>
        {status}
        <div className="pdf-toolbar-end">
          <div className="pdf-zoom" role="group" aria-label="Zoom">
            <button type="button" className="pdf-tool" aria-label="Zoom out" title="Zoom out"
              disabled={zoom <= minZoom} onClick={() => zoomTo(zoom / zoomStep)}>
              <ToolIcon path="M4 8h8" />
            </button>
            <button type="button" className="pdf-zoom-level" title="Fit to width" aria-label={`Zoom ${Math.round(zoom * 100)}%, fit to width`}
              onClick={() => zoomTo(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" className="pdf-tool" aria-label="Zoom in" title="Zoom in"
              disabled={zoom >= maxZoom} onClick={() => zoomTo(zoom * zoomStep)}>
              <ToolIcon path="M4 8h8M8 4v8" />
            </button>
          </div>
          <button type="button" className="pdf-tool" aria-pressed={hand} onClick={() => setHand((on) => !on)}
            title={hand ? "Drag to pan (click to select text instead)" : "Select text (click to drag the page instead)"}
            aria-label="Drag to pan">
            <ToolIcon path="M5.5 8.5V4.25a1 1 0 0 1 2 0V8M7.5 7.5V3.25a1 1 0 0 1 2 0V7.5M9.5 7.5V4a1 1 0 0 1 2 0v5c0 2.5-1.5 4.5-4 4.5-1.6 0-2.6-.8-3.4-2L2.6 8.9a1 1 0 0 1 1.6-1.2l1.3 1.3" />
          </button>
          <a className="pdf-open" href={documentPdfSrc(source)} target="_blank" rel="noreferrer" title="Open the PDF in a new tab">
            Open
            <ToolIcon path="M9 3h4v4M13 3 7.5 8.5M12 9.5V13H3V4h3.5" />
          </a>
        </div>
      </div>
      <div
        className="pdf-pages"
        ref={scroller}
        data-hand={hand || undefined}
        onPointerDown={startPan}
        onPointerMove={pan}
        onLostPointerCapture={endPan}
      >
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
            {ready && aspects.map((aspect, index) => (
              <PdfPage
                key={index + 1}
                number={index + 1}
                drawWidth={drawWidth}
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

/** A 16-pixel line icon for the toolbar's buttons. */
function ToolIcon({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

type PageProps = {
  number: number;
  /** The width the page is drawn at, which catches up with ``--page-px`` once it stops changing. */
  drawWidth: number;
  /** Height over width, read from the PDF. */
  aspect: number;
  regions?: Region[];
  /** Changes with each citation, so the boxes pulse again for a new one. */
  highlightKey?: string;
  root: RefObject<HTMLDivElement | null>;
};

/**
 * One page at its exact size: blank until it nears the visible area, then drawn, with its boxes.
 * Its size comes from ``--page-px``, so a resize does not render it again. A page scrolled far out
 * of view drops its drawing, which frees the canvas memory a long datasheet would otherwise pile up.
 * Its text layer is added only once the picture is drawn, so the two are not built in the same frame.
 *
 * A page drawn at one width and redrawn at another keeps the old drawing underneath until the new
 * one is ready (react-pdf hides a canvas while it draws), so a resize never flashes white. Each
 * drawing is stretched to the frame by CSS, dividing ``--page-px`` by the width it was drawn at.
 */
const PdfPage = memo(function PdfPage({ number, drawWidth, aspect, regions, highlightKey, root }: PageProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  /** The last width this page finished drawing at. */
  const [drawn, setDrawn] = useState<number | null>(null);

  // Draw within ``drawAhead`` of the view, and drop the drawing only beyond the wider ``keepAround``,
  // so a page near the edge is not drawn and dropped over and over as the view moves a little.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (near ? !entry.isIntersecting : entry.isIntersecting) setNear(!near);
    }, { root: root.current, rootMargin: near ? keepAround : drawAhead });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, root]);

  // A dropped drawing is gone, so the page has nothing drawn to keep under a new one.
  useEffect(() => {
    if (!near) setDrawn(null);
  }, [near]);

  const layers = drawn !== null && drawn !== drawWidth ? [drawn, drawWidth] : [drawWidth];
  const pixelRatio = Math.min(2, window.devicePixelRatio || 1, maxCanvasWidth / drawWidth);

  return (
    <div className="pdf-page" ref={frame} style={{ height: `calc(var(--page-px) * ${aspect} * 1px)` }}>
      {near && layers.map((layer) => (
        <div key={layer} className="pdf-page-layer" style={{ width: layer, transform: `scale(calc(var(--page-px) / ${layer}))` }}>
          <Page
            pageNumber={number}
            width={layer}
            devicePixelRatio={pixelRatio}
            renderTextLayer={layer === drawWidth && drawn === layer}
            renderAnnotationLayer={false}
            loading={null}
            onRenderSuccess={() => { if (layer === drawWidth) setDrawn(layer); }}
          />
        </div>
      ))}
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
