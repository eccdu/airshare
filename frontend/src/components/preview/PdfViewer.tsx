import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  PanelLeft,
  Printer,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import React, { useCallback, useEffect, useRef, useState } from "react";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

const CSS_UNITS = 96 / 72; // Standard 96 DPI CSS units so 100% matches Google Drive & Chrome PDF viewer
const ZOOM_STEPS = [50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const ZOOM_PRESETS = [50, 75, 100, 125, 150, 200];

interface PdfViewerProps {
  url: string;
  downloadUrl?: string | null;
  fileName?: string;
  onDownload?: () => void;
}

interface SearchMatch {
  page: number;
}

function PdfThumbnailItem({
  pdfDoc,
  pageNumber,
  active,
  onSelect,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onSelect: (page: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const thumbScale = 104 / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale: thumbScale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({ canvasContext: ctx, viewport });
        void renderTask.promise.catch(() => undefined);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pageNumber, pdfDoc]);

  return (
    <button
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`Jump to page ${pageNumber}`}
      aria-current={active ? "page" : undefined}
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        padding: 6,
        borderRadius: 8,
        border: "none",
        background: active ? "rgba(0, 90, 126, 0.22)" : "transparent",
        cursor: "pointer",
        width: "100%",
        textAlign: "left",
      }}
    >
      <span
        className="tabular-nums"
        style={{
          fontSize: 11,
          minWidth: 18,
          color: active ? "#ffffff" : "#9aa0a6",
          fontWeight: active ? 600 : 400,
        }}
      >
        {pageNumber}
      </span>
      <canvas
        ref={canvasRef}
        style={{
          background: "#ffffff",
          borderRadius: 4,
          outline: active ? "2px solid #005A7E" : "1px solid rgba(255,255,255,0.14)",
          boxShadow: "0 2px 6px rgba(0,0,0,0.35)",
          display: "block",
        }}
      />
    </button>
  );
}

function PdfPageCard({
  pdfDoc,
  pageNumber,
  scale,
  highlightQuery,
  registerRef,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  highlightQuery: string;
  registerRef: (page: number, el: HTMLDivElement | null) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: Math.round(595 * scale),
    height: Math.round(842 * scale),
  });
  const [inView, setInView] = useState(pageNumber <= 3);

  useEffect(() => {
    const el = wrapperRef.current;
    registerRef(pageNumber, el);
    return () => registerRef(pageNumber, null);
  }, [pageNumber, registerRef]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
          }
        }
      },
      { rootMargin: "700px 0px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayerInstance: pdfjsLib.TextLayer | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        setPageDims({
          width: Math.floor(viewport.width),
          height: Math.floor(viewport.height),
        });

        if (!inView) return;

        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext("2d");
          if (ctx) {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.floor(viewport.width * dpr);
            canvas.height = Math.floor(viewport.height * dpr);
            canvas.style.width = `${Math.floor(viewport.width)}px`;
            canvas.style.height = `${Math.floor(viewport.height)}px`;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            renderTask = page.render({ canvasContext: ctx, viewport });
            await renderTask.promise.catch(() => undefined);
          }
        }

        if (cancelled) return;
        const tlContainer = textLayerRef.current;
        if (tlContainer) {
          tlContainer.innerHTML = "";
          tlContainer.style.setProperty("--scale-factor", String(scale));
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textLayerInstance = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: tlContainer,
            viewport,
          });
          await textLayerInstance.render().catch(() => undefined);

          if (!cancelled && highlightQuery.trim()) {
            const needle = highlightQuery.trim().toLowerCase();
            for (const span of tlContainer.querySelectorAll("span")) {
              if ((span.textContent || "").toLowerCase().includes(needle)) {
                span.classList.add("as-pdf-hit");
              }
            }
          }
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayerInstance?.cancel();
    };
  }, [highlightQuery, inView, pageNumber, pdfDoc, scale]);

  return (
    <div
      ref={wrapperRef}
      data-page-number={pageNumber}
      style={{
        position: "relative",
        width: pageDims.width,
        height: pageDims.height,
        background: "#ffffff",
        boxShadow: "0 4px 18px rgba(0, 0, 0, 0.45)",
        flexShrink: 0,
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%" }}
      />
      <div ref={textLayerRef} className="textLayer" />
    </div>
  );
}

export function PdfViewer({ url, downloadUrl, fileName, onDownload }: PdfViewerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [numPages, setNumPages] = useState(0);
  const [basePageWidth, setBasePageWidth] = useState(612);
  const [fitWidth, setFitWidth] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [containerWidth, setContainerWidth] = useState(900);
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchText, setSearchText] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [matchCursor, setMatchCursor] = useState(0);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setSearchStatus(null);
    setSearchMatches([]);
    setActiveQuery("");
    setPageNum(1);
    setPageInput("1");
    setFitWidth(false);
    setZoomPct(100);

    const task = pdfjsLib.getDocument({ url });
    task.promise
      .then(async (doc) => {
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        try {
          const firstPage = await doc.getPage(1);
          if (!cancelled) {
            const vp = firstPage.getViewport({ scale: 1 });
            setBasePageWidth(vp.width || 612);
          }
        } catch {
          // keep default width
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load PDF");
        }
      });

    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [url]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [showThumbnails]);

  const fitWidthPct = Math.max(
    50,
    Math.min(
      200,
      Math.round(((containerWidth - 56) / Math.max(200, basePageWidth * CSS_UNITS)) * 100)
    )
  );
  const displayZoomPct = fitWidth ? fitWidthPct : zoomPct;
  const effectiveScale = (displayZoomPct / 100) * CSS_UNITS;

  const stepZoom = (direction: -1 | 1) => {
    const base = displayZoomPct;
    setFitWidth(false);
    if (direction > 0) {
      const next = ZOOM_STEPS.find((z) => z > base) ?? 300;
      setZoomPct(next);
    } else {
      const prev = [...ZOOM_STEPS].reverse().find((z) => z < base) ?? 50;
      setZoomPct(prev);
    }
  };

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(page, el);
    else pageRefs.current.delete(page);
  }, []);

  const scrollToPage = useCallback(
    (targetPage: number) => {
      const clamped = Math.max(1, Math.min(numPages || 1, targetPage));
      setPageNum(clamped);
      setPageInput(String(clamped));
      const el = pageRefs.current.get(clamped);
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    },
    [numPages]
  );

  const handleScrollTrack = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    const targetY = containerTop + container.clientHeight * 0.35;
    let closestPage = pageNum;
    let closestDist = Infinity;

    for (const [p, el] of pageRefs.current.entries()) {
      const rect = el.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const dist = Math.abs(center - targetY);
      if (dist < closestDist) {
        closestDist = dist;
        closestPage = p;
      }
    }
    if (closestPage !== pageNum) {
      setPageNum(closestPage);
      setPageInput(String(closestPage));
    }
  }, [numPages, pageNum]);

  const runSearch = async (direction: 1 | -1 = 1) => {
    const needle = searchText.trim().toLowerCase();
    if (!pdfDoc || !needle) {
      setSearchStatus(null);
      setSearchMatches([]);
      setActiveQuery("");
      return;
    }

    setActiveQuery(searchText.trim());
    if (activeQuery.toLowerCase() === needle && searchMatches.length > 0) {
      const nextIdx = (matchCursor + direction + searchMatches.length) % searchMatches.length;
      setMatchCursor(nextIdx);
      const target = searchMatches[nextIdx]!;
      scrollToPage(target.page);
      setSearchStatus(`${nextIdx + 1} / ${searchMatches.length}`);
      return;
    }

    const matches: SearchMatch[] = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const combined = textContent.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .toLowerCase();
      if (combined.includes(needle)) {
        matches.push({ page: p });
      }
    }
    setSearchMatches(matches);
    if (matches.length === 0) {
      setSearchStatus("No matches");
      return;
    }
    const idx = Math.max(0, matches.findIndex((m) => m.page >= pageNum));
    setMatchCursor(idx);
    scrollToPage(matches[idx]!.page);
    setSearchStatus(`${idx + 1} / ${matches.length}`);
  };

  if (error) {
    return (
      <div
        role="alert"
        style={{ padding: 32, textAlign: "center", color: "var(--as-danger)" }}
      >
        {error}
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
        background: "#1e1f20",
        color: "#e8eaed",
      }}
    >
      {/* Floating Google-Drive-style Pill Control Bar */}
      <div
        role="toolbar"
        aria-label="PDF viewer controls"
        style={{
          margin: "10px auto 0",
          maxWidth: "calc(100% - 24px)",
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
          padding: "5px 12px",
          borderRadius: 24,
          background: "#2b2c2e",
          border: "1px solid rgba(255, 255, 255, 0.1)",
          boxShadow: "0 2px 10px rgba(0, 0, 0, 0.35)",
          zIndex: 4,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          className="icon-btn"
          style={{ color: showThumbnails ? "#ffffff" : "#9aa0a6", width: 30, height: 30 }}
          onClick={() => setShowThumbnails((s) => !s)}
          aria-label="Toggle page thumbnails"
          aria-pressed={showThumbnails}
        >
          <PanelLeft size={16} strokeWidth={1.5} />
        </button>

        <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.14)" }} />

        <button
          type="button"
          className="icon-btn"
          style={{ color: "#e8eaed", width: 28, height: 28 }}
          disabled={pageNum <= 1}
          onClick={() => scrollToPage(pageNum - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = parseInt(pageInput, 10);
            if (Number.isFinite(parsed)) scrollToPage(parsed);
          }}
          style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}
        >
          <span>Page</span>
          <input
            aria-label="Current page number"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={() => {
              const parsed = parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) scrollToPage(parsed);
              else setPageInput(String(pageNum));
            }}
            className="tabular-nums"
            style={{
              width: 38,
              height: 24,
              textAlign: "center",
              borderRadius: 4,
              border: "1px solid rgba(255,255,255,0.22)",
              background: "#1e1f20",
              color: "#ffffff",
              fontSize: 12,
            }}
          />
          <span className="tabular-nums" style={{ color: "#9aa0a6" }}>
            / {numPages || "—"}
          </span>
        </form>

        <button
          type="button"
          className="icon-btn"
          style={{ color: "#e8eaed", width: 28, height: 28 }}
          disabled={pageNum >= numPages}
          onClick={() => scrollToPage(pageNum + 1)}
          aria-label="Next page"
        >
          <ChevronRight size={16} />
        </button>

        <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.14)" }} />

        <button
          type="button"
          className="icon-btn"
          style={{ color: "#e8eaed", width: 28, height: 28 }}
          onClick={() => stepZoom(-1)}
          aria-label="Zoom out"
        >
          <ZoomOut size={15} />
        </button>

        <select
          aria-label="PDF zoom preset"
          value={fitWidth ? "fit" : String(displayZoomPct)}
          onChange={(e) => {
            const val = e.target.value;
            if (val === "fit") {
              setFitWidth(true);
            } else {
              setFitWidth(false);
              setZoomPct(Number(val));
            }
          }}
          className="tabular-nums"
          style={{
            height: 26,
            padding: "0 6px",
            borderRadius: 6,
            border: "1px solid rgba(255,255,255,0.18)",
            background: "#1e1f20",
            color: "#e8eaed",
            fontSize: 12,
          }}
        >
          <option value="fit">Fit width ({fitWidthPct}%)</option>
          {!fitWidth && !ZOOM_PRESETS.includes(displayZoomPct) && (
            <option value={String(displayZoomPct)}>{displayZoomPct}%</option>
          )}
          {ZOOM_PRESETS.map((pct) => (
            <option key={pct} value={String(pct)}>
              {pct}%
            </option>
          ))}
        </select>

        <button
          type="button"
          className="icon-btn"
          style={{ color: "#e8eaed", width: 28, height: 28 }}
          onClick={() => stepZoom(1)}
          aria-label="Zoom in"
        >
          <ZoomIn size={15} />
        </button>

        <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.14)" }} />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(1);
          }}
          style={{ display: "flex", alignItems: "center", gap: 4 }}
        >
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Find in PDF..."
            aria-label="Find text in PDF"
            style={{
              width: 136,
              height: 26,
              padding: "0 8px",
              borderRadius: 6,
              border: "1px solid rgba(255,255,255,0.18)",
              background: "#1e1f20",
              color: "#ffffff",
              fontSize: 12,
            }}
          />
          <button
            type="submit"
            className="icon-btn"
            aria-label="Find next in PDF"
            style={{ color: "#e8eaed", width: 26, height: 26 }}
          >
            <Search size={14} />
          </button>
          {searchMatches.length > 0 && (
            <>
              <button
                type="button"
                className="icon-btn"
                aria-label="Previous search match"
                onClick={() => void runSearch(-1)}
                style={{ color: "#e8eaed", width: 24, height: 24 }}
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Next search match"
                onClick={() => void runSearch(1)}
                style={{ color: "#e8eaed", width: 24, height: 24 }}
              >
                <ChevronDown size={14} />
              </button>
            </>
          )}
          {searchStatus && (
            <span className="tabular-nums" style={{ fontSize: 11, color: "#9aa0a6" }}>
              {searchStatus}
            </span>
          )}
        </form>

        <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.14)" }} />

        <button
          type="button"
          className="icon-btn"
          style={{ color: "#e8eaed", width: 28, height: 28 }}
          aria-label="Print PDF"
          onClick={() => window.print()}
        >
          <Printer size={15} />
        </button>

        {downloadUrl &&
          (onDownload ? (
            <button
              type="button"
              onClick={onDownload}
              className="icon-btn"
              aria-label="Download PDF"
              style={{ color: "#e8eaed", width: 28, height: 28 }}
            >
              <Download size={15} />
            </button>
          ) : (
            <a
              href={downloadUrl}
              download={fileName || "document.pdf"}
              className="icon-btn"
              aria-label="Download PDF"
              style={{ color: "#e8eaed", width: 28, height: 28, textDecoration: "none" }}
            >
              <Download size={15} />
            </a>
          ))}
      </div>

      {/* Main Split Stage: Left Thumbnail Sidebar + Vertical Multi-Page Canvas */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
        {showThumbnails && pdfDoc && (
          <aside
            aria-label="PDF page thumbnails"
            className="hide-sm"
            style={{
              width: 152,
              flexShrink: 0,
              overflowY: "auto",
              padding: "14px 10px",
              borderRight: "1px solid rgba(255, 255, 255, 0.08)",
              background: "#1b1c1d",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {Array.from({ length: numPages }, (_, idx) => idx + 1).map((p) => (
              <PdfThumbnailItem
                key={p}
                pdfDoc={pdfDoc}
                pageNumber={p}
                active={p === pageNum}
                onSelect={scrollToPage}
              />
            ))}
          </aside>
        )}

        <div
          ref={scrollContainerRef}
          onScroll={handleScrollTrack}
          className="as-pdf-print-area"
          style={{
            flex: 1,
            overflowY: "auto",
            overflowX: "auto",
            padding: "20px 24px 36px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 18,
          }}
        >
          {!pdfDoc && (
            <div style={{ margin: "auto", color: "#9aa0a6", fontSize: 13 }}>
              Loading PDF pages…
            </div>
          )}
          {pdfDoc &&
            Array.from({ length: numPages }, (_, idx) => idx + 1).map((p) => (
              <PdfPageCard
                key={p}
                pdfDoc={pdfDoc}
                pageNumber={p}
                scale={effectiveScale}
                highlightQuery={activeQuery}
                registerRef={registerPageRef}
              />
            ))}
        </div>
      </div>
    </div>
  );
}
