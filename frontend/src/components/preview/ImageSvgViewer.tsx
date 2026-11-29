import DOMPurify from "dompurify";
import { RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface ImageSvgViewerProps {
  url: string;
  name: string;
  isSvg: boolean;
}

export function ImageSvgViewer({ url, name, isSvg }: ImageSvgViewerProps) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dragRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const pinchDistRef = useRef<number | null>(null);

  useEffect(() => {
    setError(null);
    if (!isSvg) {
      setSvgMarkup(null);
      return;
    }
    let cancelled = false;
    fetch(url)
      .then(async (r) => {
        if (!r.ok) {
          let msg = `Failed to load SVG (${r.status})`;
          try {
            const parsed = (await r.json()) as { error?: string };
            if (parsed.error) msg = parsed.error;
          } catch {
            // Non-JSON body
          }
          throw new Error(msg);
        }
        return r.text();
      })
      .then((raw) => {
        if (!cancelled) {
          setSvgMarkup(DOMPurify.sanitize(raw, { USE_PROFILES: { svg: true } }));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load SVG");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isSvg, url]);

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
          gap: 8,
          padding: 8,
          borderBottom: "1px solid var(--as-border)",
          background: "var(--as-bg-surface)",
        }}
      >
        <button
          type="button"
          className="icon-btn"
          aria-label="Zoom out"
          onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
        >
          <ZoomOut size={16} />
        </button>
        <span className="tabular-nums" style={{ fontSize: 12, minWidth: 48, textAlign: "center" }}>
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
        >
          <ZoomIn size={16} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Rotate left"
          onClick={() => setRotation((r) => (r - 90) % 360)}
        >
          <RotateCcw size={16} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Rotate right"
          onClick={() => setRotation((r) => (r + 90) % 360)}
        >
          <RotateCw size={16} />
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 30, fontSize: 12 }}
          onClick={() => {
            setZoom(1);
            setRotation(0);
            setOffset({ x: 0, y: 0 });
          }}
        >
          Reset
        </button>
      </div>

      <div
        style={{
          flex: 1,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--as-bg-app)",
          cursor: "grab",
          touchAction: "none",
        }}
        onWheel={(e) => {
          e.preventDefault();
          setZoom((z) =>
            Math.max(0.25, Math.min(5, Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2))))
          );
        }}
        onMouseDown={(e) => {
          dragRef.current = { x: e.clientX, y: e.clientY, origX: offset.x, origY: offset.y };
        }}
        onMouseMove={(e) => {
          if (!dragRef.current) return;
          setOffset({
            x: dragRef.current.origX + (e.clientX - dragRef.current.x),
            y: dragRef.current.origY + (e.clientY - dragRef.current.y),
          });
        }}
        onMouseUp={() => {
          dragRef.current = null;
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2) {
            const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
            const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
            const dist = Math.hypot(dx, dy);
            if (pinchDistRef.current) {
              const ratio = dist / pinchDistRef.current;
              setZoom((z) => Math.max(0.25, Math.min(5, z * ratio)));
            }
            pinchDistRef.current = dist;
          }
        }}
        onTouchEnd={() => {
          pinchDistRef.current = null;
        }}
      >
        <div
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom}) rotate(${rotation}deg)`,
            transition: dragRef.current ? "none" : "transform 100ms ease-out",
          }}
        >
          {isSvg && svgMarkup ? (
            <div
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
              style={{ maxWidth: "78vw", maxHeight: "72vh" }}
            />
          ) : (
            <img
              src={url}
              alt={name}
              draggable={false}
              style={{ maxWidth: "80vw", maxHeight: "74vh", objectFit: "contain" }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
