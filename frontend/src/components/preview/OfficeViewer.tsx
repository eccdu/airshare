import DOMPurify from "dompurify";
import JSZip from "jszip";
import mammoth from "mammoth";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import * as XLSX from "xlsx";

interface OfficeViewerProps {
  url: string;
  kind: "word" | "excel" | "powerpoint";
  name: string;
}

export function OfficeViewer({ url, kind, name }: OfficeViewerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [docHtml, setDocHtml] = useState<string>("");
  const [sheets, setSheets] = useState<Array<{ name: string; rows: string[][] }>>([]);
  const [activeSheet, setActiveSheet] = useState(0);
  const [slides, setSlides] = useState<Array<{ number: number; text: string[] }>>([]);
  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch document (${res.status})`);
        const buffer = await res.arrayBuffer();
        if (cancelled) return;

        if (kind === "word") {
          const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
          setDocHtml(DOMPurify.sanitize(result.value));
        } else if (kind === "excel") {
          const wb = XLSX.read(buffer, { type: "array" });
          const parsed = wb.SheetNames.map((sheetName) => {
            const ws = wb.Sheets[sheetName]!;
            const rows = XLSX.utils.sheet_to_json<string[]>(ws, {
              header: 1,
              defval: "",
              raw: false,
            });
            return { name: sheetName, rows };
          });
          setSheets(parsed);
          setActiveSheet(0);
        } else if (kind === "powerpoint") {
          const zip = await JSZip.loadAsync(buffer);
          const slideFiles = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort((a, b) => {
              const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
              const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
              return na - nb;
            });

          const parsedSlides: Array<{ number: number; text: string[] }> = [];
          const parser = new DOMParser();

          for (let i = 0; i < slideFiles.length; i++) {
            const xml = await zip.files[slideFiles[i]!]!.async("string");
            const doc = parser.parseFromString(xml, "application/xml");
            const paragraphs = Array.from(doc.getElementsByTagName("a:p"))
              .map((p) =>
                Array.from(p.getElementsByTagName("a:t"))
                  .map((t) => t.textContent || "")
                  .join("")
                  .trim()
              )
              .filter(Boolean);
            parsedSlides.push({ number: i + 1, text: paragraphs });
          }
          setSlides(parsedSlides);
          setSlideIdx(0);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : `Unable to render ${name} inline. Download the file to open locally.`
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [kind, name, url]);

  if (loading) {
    return (
      <div style={{ padding: 32, textAlign: "center", color: "var(--as-text-muted)" }}>
        Rendering {name}…
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: 32, textAlign: "center", color: "var(--as-text-secondary)" }}>
        <p style={{ color: "var(--as-danger)" }}>{error}</p>
      </div>
    );
  }

  if (kind === "word") {
    return (
      <div style={{ flex: 1, overflowY: "auto", padding: 24, background: "var(--as-bg-app)" }}>
        <article
          dangerouslySetInnerHTML={{ __html: docHtml }}
          style={{
            maxWidth: 820,
            margin: "0 auto",
            padding: "32px 40px",
            background: "#ffffff",
            color: "#111827",
            borderRadius: "var(--as-radius-md)",
            boxShadow: "var(--as-shadow-md)",
            lineHeight: 1.65,
          }}
        />
      </div>
    );
  }

  if (kind === "excel") {
    const current = sheets[activeSheet];
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
        <div
          style={{
            display: "flex",
            gap: 4,
            padding: "8px 12px",
            borderBottom: "1px solid var(--as-border)",
            background: "var(--as-bg-rail)",
            overflowX: "auto",
          }}
        >
          {sheets.map((s, idx) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveSheet(idx)}
              className={idx === activeSheet ? "btn btn-primary" : "btn btn-secondary"}
              style={{ height: 30, padding: "0 12px", fontSize: 12 }}
            >
              {s.name}
            </button>
          ))}
        </div>
        <div style={{ flex: 1, overflow: "auto", background: "var(--as-bg-surface)" }}>
          <table
            style={{
              borderCollapse: "collapse",
              width: "100%",
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <tbody>
              {(current?.rows || []).slice(0, 1000).map((row, rIdx) => (
                <tr
                  key={rIdx}
                  style={{
                    background:
                      rIdx === 0 ? "var(--as-bg-rail)" : "transparent",
                    fontWeight: rIdx === 0 ? 500 : 400,
                  }}
                >
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      style={{
                        border: "1px solid var(--as-border)",
                        padding: "6px 10px",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {String(cell ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const currentSlide = slides[slideIdx];
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: 8,
          borderBottom: "1px solid var(--as-border)",
        }}
      >
        <button
          type="button"
          className="icon-btn"
          disabled={slideIdx <= 0}
          onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
        >
          <ChevronLeft size={16} />
        </button>
        <span className="tabular-nums" style={{ fontSize: 13 }}>
          Slide {slides.length > 0 ? slideIdx + 1 : 0} / {slides.length}
        </span>
        <button
          type="button"
          className="icon-btn"
          disabled={slideIdx >= slides.length - 1}
          onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "var(--as-bg-app)",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 780,
            minHeight: 380,
            padding: 36,
            background: "var(--as-bg-surface)",
            border: "1px solid var(--as-border)",
            borderRadius: "var(--as-radius-lg)",
            boxShadow: "var(--as-shadow-md)",
          }}
        >
          {currentSlide ? (
            currentSlide.text.length > 0 ? (
              currentSlide.text.map((line, i) => (
                <p
                  key={i}
                  style={{
                    margin: "0 0 12px",
                    fontSize: i === 0 ? 20 : 15,
                    fontWeight: i === 0 ? 500 : 400,
                  }}
                >
                  {line}
                </p>
              ))
            ) : (
              <p style={{ color: "var(--as-text-muted)" }}>
                Slide {currentSlide.number} (visual/media slide)
              </p>
            )
          ) : (
            <p style={{ color: "var(--as-text-muted)" }}>No slides extracted</p>
          )}
        </div>
      </div>
    </div>
  );
}
