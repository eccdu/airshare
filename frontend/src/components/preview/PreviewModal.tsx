import { Download, ExternalLink, X } from "lucide-react";
import React, { Suspense, useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTransfer } from "../../context/TransferContext";
import type { DriveItem } from "../../types/api";
import { FileTypeIcon } from "../../utils/fileVisuals";
import { detectPreviewCategory, formatBytes } from "../../utils/format";

const PdfViewer = React.lazy(() =>
  import("./PdfViewer").then((m) => ({ default: m.PdfViewer }))
);
const OfficeViewer = React.lazy(() =>
  import("./OfficeViewer").then((m) => ({ default: m.OfficeViewer }))
);
const ImageSvgViewer = React.lazy(() =>
  import("./ImageSvgViewer").then((m) => ({ default: m.ImageSvgViewer }))
);
const TextCodeViewer = React.lazy(() =>
  import("./TextCodeViewer").then((m) => ({ default: m.TextCodeViewer }))
);
const MediaPlayer = React.lazy(() =>
  import("./MediaPlayer").then((m) => ({ default: m.MediaPlayer }))
);
const ZipViewer = React.lazy(() =>
  import("./ZipViewer").then((m) => ({ default: m.ZipViewer }))
);
const CadViewer = React.lazy(() =>
  import("./CadViewer").then((m) => ({ default: m.CadViewer }))
);

interface PreviewModalProps {
  item: DriveItem | null;
  onClose: () => void;
}

export function PreviewModal({ item, onClose }: PreviewModalProps) {
  const { api } = useAuth();
  const { startDownload } = useTransfer();
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const category = item ? detectPreviewCategory(item) : "other";
  const isGoogleDoc = Boolean(
    item?.mimeType.startsWith("application/vnd.google-apps.")
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!item) {
      setStreamUrl(null);
      setDownloadUrl(null);
      return;
    }

    let cancelled = false;
    setError(null);
    setStreamUrl(null);

    const fetchTicket = async (): Promise<string | null> => {
      try {
        const ticket = await api.createStreamTicket(item.driveId);
        if (cancelled) return null;
        const exportMode =
          isGoogleDoc && (category === "word" || category === "excel" || category === "powerpoint")
            ? "office"
            : isGoogleDoc
              ? "pdf"
              : undefined;
        const nextStream = api.buildStreamUrl(item.driveId, ticket, {
          export: exportMode,
        });
        setStreamUrl(nextStream);
        setDownloadUrl(
          api.buildStreamUrl(item.driveId, ticket, {
            download: true,
            export: exportMode,
          })
        );
        return nextStream;
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to initialize preview");
        }
        return null;
      }
    };

    void fetchTicket();

    return () => {
      cancelled = true;
    };
  }, [api, category, isGoogleDoc, item]);

  if (!item) return null;

  const exportMode: "pdf" | "office" | undefined =
    isGoogleDoc && (category === "word" || category === "excel" || category === "powerpoint")
      ? "office"
      : isGoogleDoc
        ? "pdf"
        : undefined;

  const triggerTrackedDownload = () => {
    void startDownload({
      driveId: item.driveId,
      name: item.name,
      sizeBytes: item.sizeBytes,
      exportMode,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.name}`}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(0, 0, 0, 0.72)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Top Preview Bar */}
      <header
        style={{
          height: 54,
          padding: "0 16px",
          background: "var(--as-bg-surface)",
          borderBottom: "1px solid var(--as-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <FileTypeIcon item={item} size={18} />
          <span
            style={{
              fontWeight: 500,
              fontSize: 14,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {item.name}
          </span>
          <span className="tabular-nums hide-sm" style={{ fontSize: 12, color: "var(--as-text-muted)" }}>
            {formatBytes(item.sizeBytes)}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {item.webViewLink && (
            <a
              href={item.webViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary"
              style={{ height: 32, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
            >
              <ExternalLink size={14} />
              <span>Open in Drive</span>
            </a>
          )}
          {downloadUrl && (
            <button
              type="button"
              onClick={triggerTrackedDownload}
              className="btn btn-primary"
              style={{ height: 32, padding: "0 12px", fontSize: 12 }}
            >
              <Download size={14} />
              <span>Download</span>
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="Close preview"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* Preview Stage */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", background: "var(--as-bg-app)" }}>
        {error ? (
          <div style={{ margin: "auto", padding: 32, color: "var(--as-danger)" }}>{error}</div>
        ) : !streamUrl ? (
          <div style={{ margin: "auto", padding: 32, color: "var(--as-text-muted)" }}>
            Preparing preview…
          </div>
        ) : (
          <Suspense
            fallback={
              <div style={{ margin: "auto", padding: 32, color: "var(--as-text-muted)" }}>
                Loading viewer module…
              </div>
            }
          >
            {category === "pdf" && (
              <PdfViewer
                url={streamUrl}
                downloadUrl={downloadUrl}
                fileName={item.name}
                onDownload={triggerTrackedDownload}
              />
            )}
            {(category === "word" || category === "excel" || category === "powerpoint") && (
              <OfficeViewer url={streamUrl} kind={category} name={item.name} />
            )}
            {(category === "image" || category === "svg") && (
              <ImageSvgViewer
                url={streamUrl}
                name={item.name}
                isSvg={category === "svg"}
              />
            )}
            {(category === "video" || category === "audio") && (
              <MediaPlayer
                item={item}
                url={streamUrl}
                downloadUrl={downloadUrl}
                isVideo={category === "video"}
              />
            )}
            {(category === "text" || category === "markdown") && (
              <TextCodeViewer url={streamUrl} isMarkdown={category === "markdown"} />
            )}
            {category === "zip" && <ZipViewer url={streamUrl} />}
            {category === "cad" && (
              <CadViewer url={streamUrl} extension={item.extension} />
            )}
            {category === "other" && (
              <div
                style={{
                  margin: "auto",
                  padding: 32,
                  textAlign: "center",
                  color: "var(--as-text-secondary)",
                }}
              >
                <p style={{ marginBottom: 16 }}>
                  Inline preview is unavailable for <strong>.{item.extension || "file"}</strong> files.
                </p>
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={item.name}
                    className="btn btn-primary"
                    style={{ textDecoration: "none" }}
                  >
                    <Download size={16} />
                    <span>Download file</span>
                  </a>
                )}
              </div>
            )}
          </Suspense>
        )}
      </div>
    </div>
  );
}
