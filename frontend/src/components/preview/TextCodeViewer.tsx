import DOMPurify from "dompurify";
import { Copy } from "lucide-react";
import { marked } from "marked";
import { useEffect, useState } from "react";
import { useToast } from "../../context/ToastContext";

interface TextCodeViewerProps {
  url: string;
  isMarkdown: boolean;
}

export function TextCodeViewer({ url, isMarkdown }: TextCodeViewerProps) {
  const { pushToast } = useToast();
  const [content, setContent] = useState("");
  const [showRaw, setShowRaw] = useState(!isMarkdown);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(url)
      .then(async (r) => {
        if (!r.ok) {
          let msg = `Failed to load text preview (${r.status})`;
          try {
            const parsed = (await r.json()) as { error?: string };
            if (parsed.error) msg = parsed.error;
          } catch {
            // Non-JSON error body
          }
          throw new Error(msg);
        }
        return r.text();
      })
      .then((txt) => {
        if (!cancelled) setContent(txt);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load file preview");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (loading) {
    return (
      <div style={{ padding: 32, textAlign: "center", color: "var(--as-text-muted)" }}>
        Loading file contents…
      </div>
    );
  }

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

  const renderedHtml = isMarkdown
    ? DOMPurify.sanitize(marked.parse(content, { async: false }) as string)
    : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 16px",
          borderBottom: "1px solid var(--as-border)",
          background: "var(--as-bg-surface)",
        }}
      >
        <div style={{ display: "flex", gap: 6 }}>
          {isMarkdown && (
            <>
              <button
                type="button"
                className={!showRaw ? "btn btn-primary" : "btn btn-secondary"}
                style={{ height: 30, fontSize: 12 }}
                onClick={() => setShowRaw(false)}
              >
                Rendered
              </button>
              <button
                type="button"
                className={showRaw ? "btn btn-primary" : "btn btn-secondary"}
                style={{ height: 30, fontSize: 12 }}
                onClick={() => setShowRaw(true)}
              >
                Source
              </button>
            </>
          )}
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 30, fontSize: 12 }}
          onClick={async () => {
            await navigator.clipboard?.writeText(content);
            pushToast("Copied contents to clipboard", "success");
          }}
        >
          <Copy size={14} />
          <span>Copy</span>
        </button>
      </div>

      <div style={{ flex: 1, overflow: "auto", padding: 20, background: "var(--as-bg-app)" }}>
        {!showRaw && isMarkdown ? (
          <article
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
            style={{
              maxWidth: 820,
              margin: "0 auto",
              padding: 28,
              borderRadius: "var(--as-radius-md)",
              background: "var(--as-bg-surface)",
              border: "1px solid var(--as-border)",
              lineHeight: 1.65,
            }}
          />
        ) : (
          <pre
            style={{
              margin: 0,
              padding: 20,
              borderRadius: "var(--as-radius-md)",
              background: "var(--as-bg-surface)",
              border: "1px solid var(--as-border)",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 13,
              lineHeight: 1.55,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {content}
          </pre>
        )}
      </div>
    </div>
  );
}
