import { History, Share2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import type { DriveItem } from "../../types/api";
import { FileTypeIcon } from "../../utils/fileVisuals";
import { canUserMutateItem, formatBytes, formatDateTime } from "../../utils/format";

interface DetailsDrawerProps {
  item: DriveItem | null;
  onClose: () => void;
  onOpenVersions: (item: DriveItem) => void;
  onOpenShare: (item: DriveItem) => void;
}

export function DetailsDrawer({
  item,
  onClose,
  onOpenVersions,
  onOpenShare,
}: DetailsDrawerProps) {
  const { api, user } = useAuth();
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!item || !item.hasThumbnail || item.isFolder) {
      setThumbUrl(null);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    (async () => {
      try {
        objectUrl = await api.fetchThumbnailBlobUrl(item.driveId, controller.signal);
        if (!controller.signal.aborted) {
          setThumbUrl(objectUrl);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, item]);

  const canMutate = item ? canUserMutateItem(item, user?.email, user?.role) : false;

  return (
    <aside
      aria-label="File details and properties"
      style={{
        width: 312,
        height: "100%",
        borderLeft: "1px solid var(--as-border)",
        background: "var(--as-bg-surface)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
        overflowY: "auto",
      }}
    >
      <div
        style={{
          height: 52,
          padding: "0 16px",
          borderBottom: "1px solid var(--as-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <span style={{ fontWeight: 500, fontSize: 15 }}>
          {item ? "Details" : "Select an item"}
        </span>
        <button type="button" onClick={onClose} className="icon-btn" aria-label="Close details">
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>

      {!item ? (
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            textAlign: "center",
            color: "var(--as-text-muted)",
            fontSize: 13,
          }}
        >
          Click any file or folder to inspect its properties, Drive ID, uploader, and history.
        </div>
      ) : (
        <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Preview Banner */}
          <div
            style={{
              height: 156,
              borderRadius: "var(--as-radius-md)",
              border: "1px solid var(--as-border)",
              background: "var(--as-bg-rail)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
            }}
          >
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt={item.name}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : (
              <FileTypeIcon item={item} size={44} />
            )}
          </div>

          <div style={{ fontWeight: 500, fontSize: 15, wordBreak: "break-word" }}>
            {item.name}
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            {!item.isFolder && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1, height: 34, fontSize: 12 }}
                onClick={() => onOpenVersions(item)}
              >
                <History size={14} strokeWidth={1.5} />
                <span>Versions</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canMutate && !item.publicShareLink}
              style={{ flex: 1, height: 34, fontSize: 12 }}
              onClick={() => onOpenShare(item)}
            >
              <Share2 size={14} strokeWidth={1.5} />
              <span>Share</span>
            </button>
          </div>

          {/* Properties Table */}
          <dl
            style={{
              margin: 0,
              display: "grid",
              gridTemplateColumns: "1fr",
              gap: 12,
              borderTop: "1px solid var(--as-border)",
              paddingTop: 14,
              fontSize: 13,
            }}
          >
            <div>
              <dt style={{ fontSize: 11, color: "var(--as-text-muted)", marginBottom: 2 }}>Type</dt>
              <dd style={{ margin: 0 }}>{item.isFolder ? "Folder" : item.mimeType}</dd>
            </div>
            <div>
              <dt style={{ fontSize: 11, color: "var(--as-text-muted)", marginBottom: 2 }}>Size</dt>
              <dd className="tabular-nums" style={{ margin: 0 }}>
                {item.isFolder ? "—" : formatBytes(item.sizeBytes)}
              </dd>
            </div>
            <div>
              <dt style={{ fontSize: 11, color: "var(--as-text-muted)", marginBottom: 2 }}>
                Uploader
              </dt>
              <dd style={{ margin: 0, wordBreak: "break-all" }}>
                {item.uploadedBy || "Pre-existing Drive item (Read-only for users)"}
              </dd>
            </div>
            <div>
              <dt style={{ fontSize: 11, color: "var(--as-text-muted)", marginBottom: 2 }}>
                Created Date
              </dt>
              <dd className="tabular-nums" style={{ margin: 0 }}>
                {formatDateTime(item.createdTime)}
              </dd>
            </div>
            <div>
              <dt style={{ fontSize: 11, color: "var(--as-text-muted)", marginBottom: 2 }}>
                Modified Date
              </dt>
              <dd className="tabular-nums" style={{ margin: 0 }}>
                {formatDateTime(item.modifiedTime)}
              </dd>
            </div>
            <div>
              <dt style={{ fontSize: 11, color: "var(--as-text-muted)", marginBottom: 2 }}>
                Drive ID
              </dt>
              <dd
                style={{
                  margin: 0,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: 11,
                  color: "var(--as-text-secondary)",
                  wordBreak: "break-all",
                }}
              >
                {item.driveId}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </aside>
  );
}
