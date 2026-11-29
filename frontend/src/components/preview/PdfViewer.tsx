import { ChevronLeft, ChevronRight, Search, ZoomIn, ZoomOut } from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import React, { useEffect, useRef, useState } from "react";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export function PdfViewer({ url }: { url: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.25);
  const [error, setError] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [searchStatus, setSearchStatus] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setSearchStatus(null);
    const task = pdfjsLib.getDocument({ url });
    task.promise
      .then((doc) => {
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum(1);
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
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc.getPage(pageNum).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, viewport });
      void renderTask.promise.catch(() => undefined);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pageNum, pdfDoc, scale]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const needle = searchText.trim().toLowerCase();
    if (!pdfDoc || !needle) {
      setSearchStatus(null);
      return;
    }
    const matchedPages: number[] = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const combined = textContent.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .toLowerCase();
      if (combined.includes(needle)) {
        matchedPages.push(p);
      }
    }
    if (matchedPages.length === 0) {
      setSearchStatus("No matches");
      return;
    }
    const nextMatch = matchedPages.find((p) => p > pageNum) ?? matchedPages[0]!;
    setPageNum(nextMatch);
    setSearchStatus(`${matchedPages.length} match${matchedPages.length > 1 ? "es" : ""}`);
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
    <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          padding: 8,
          borderBottom: "1px solid var(--as-border)",
          background: "var(--as-bg-surface)",
        }}
      >
        <button
          type="button"
          className="icon-btn"
          disabled={pageNum <= 1}
          onClick={() => setPageNum((p) => Math.max(1, p - 1))}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
        </button>
        <span className="tabular-nums" style={{ fontSize: 13 }}>
          Page {pageNum} / {numPages || "—"}
        </span>
        <button
          type="button"
          className="icon-btn"
          disabled={pageNum >= numPages}
          onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
          aria-label="Next page"
        >
          <ChevronRight size={16} />
        </button>

        <div style={{ width: 1, height: 20, background: "var(--as-border)" }} />

        <button
          type="button"
          className="icon-btn"
          onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
          aria-label="Zoom out"
        >
          <ZoomOut size={16} />
        </button>
        <span className="tabular-nums" style={{ fontSize: 12 }}>
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setScale((s) => Math.min(3, Number((s + 0.25).toFixed(2))))}
          aria-label="Zoom in"
        >
          <ZoomIn size={16} />
        </button>

        <div style={{ width: 1, height: 20, background: "var(--as-border)" }} />

        <form
          onSubmit={(e) => void handleSearchSubmit(e)}
          style={{ display: "flex", alignItems: "center", gap: 6 }}
        >
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Find in PDF..."
            aria-label="Find text in PDF"
            className="field-input"
            style={{ width: 150, height: 30, fontSize: 12 }}
          />
          <button
            type="submit"
            className="icon-btn"
            aria-label="Find next in PDF"
            style={{ width: 30, height: 30 }}
          >
            <Search size={14} />
          </button>
          {searchStatus && (
            <span className="tabular-nums" style={{ fontSize: 11, color: "var(--as-text-muted)" }}>
              {searchStatus}
            </span>
          )}
        </form>
      </div>

      <div
        style={{
          flex: 1,
          overflow: "auto",
          display: "flex",
          justifyContent: "center",
          padding: 20,
          background: "var(--as-bg-app)",
        }}
      >
        <canvas
          ref={canvasRef}
          style={{ boxShadow: "var(--as-shadow-md)", background: "#ffffff" }}
        />
      </div>
    </div>
  );
}
