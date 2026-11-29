import { Download, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import type { DriveItem, RevisionItem } from "../../types/api";
import { canUserMutateItem, formatBytes, formatDateTime } from "../../utils/format";

interface VersionHistoryModalProps {
  item: DriveItem | null;
  onClose: () => void;
  onRestored: () => void;
}

export function VersionHistoryModal({
  item,
  onClose,
  onRestored,
}: VersionHistoryModalProps) {
  const { api, user } = useAuth();
  const { pushToast } = useToast();
  const [revisions, setRevisions] = useState<RevisionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    let active = true;
    setLoading(true);
    api
      .listVersions(item.driveId)
      .then((list) => {
        if (active) setRevisions(list);
      })
      .catch((err) => {
        if (active) {
          pushToast(
            err instanceof Error ? err.message : "Failed to load version history",
            "error"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, item, pushToast]);

  if (!item) return null;

  const canRestore = canUserMutateItem(item, user?.email, user?.role);

  const handleDownloadRevision = async (revId: string) => {
    try {
      const ticket = await api.createStreamTicket(item.driveId);
      const url = api.buildVersionDownloadUrl(item.driveId, revId, ticket);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Download failed", "error");
    }
  };

  const handleRestoreRevision = async (revId: string) => {
    setRestoringId(revId);
    try {
      await api.restoreVersion(item.driveId, revId);
      pushToast("Previous version restored", "success");
      onRestored();
      onClose();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to restore version", "error");
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-panel"
        style={{ maxWidth: 540, padding: 20 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 14,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 500 }}>
            Version history — {item.name}
          </h2>
          <button type="button" onClick={onClose} className="icon-btn" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            maxHeight: 340,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {loading ? (
            <div style={{ padding: 20, color: "var(--as-text-muted)", fontSize: 13 }}>
              Loading revisions…
            </div>
          ) : revisions.length === 0 ? (
            <div style={{ padding: 20, color: "var(--as-text-muted)", fontSize: 13 }}>
              No previous revisions found.
            </div>
          ) : (
            revisions.map((rev, idx) => (
              <div
                key={rev.id}
                style={{
                  padding: "10px 12px",
                  borderRadius: "var(--as-radius-md)",
                  border: "1px solid var(--as-border)",
                  background: idx === 0 ? "var(--as-primary-soft)" : "var(--as-bg-rail)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>
                    {idx === 0 ? "Current version" : `Version ${revisions.length - idx}`}
                  </div>
                  <div className="tabular-nums" style={{ fontSize: 12, color: "var(--as-text-secondary)" }}>
                    {formatDateTime(rev.modifiedTime)} • {formatBytes(rev.sizeBytes)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 32, padding: "0 10px", fontSize: 12 }}
                    onClick={() => void handleDownloadRevision(rev.id)}
                  >
                    <Download size={14} />
                    <span>Download</span>
                  </button>
                  {idx > 0 && canRestore && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ height: 32, padding: "0 10px", fontSize: 12 }}
                      disabled={restoringId === rev.id}
                      onClick={() => void handleRestoreRevision(rev.id)}
                    >
                      <RotateCcw size={14} />
                      <span>{restoringId === rev.id ? "Restoring…" : "Restore"}</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
