import { Copy, Globe, Link2Off } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import type { DriveItem } from "../../types/api";
import { canUserMutateItem } from "../../utils/format";

interface ShareModalProps {
  item: DriveItem | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function ShareModal({ item, onClose, onUpdated }: ShareModalProps) {
  const { api, user } = useAuth();
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [livePublicLink, setLivePublicLink] = useState<string | null>(
    item?.publicShareLink ?? null
  );

  useEffect(() => {
    setLivePublicLink(item?.publicShareLink ?? null);
  }, [item?.driveId, item?.publicShareLink]);

  if (!item) return null;

  const canMutate = canUserMutateItem(item, user?.email, user?.role);
  const shareUrl = livePublicLink || item.webViewLink;

  const handleGenerate = async () => {
    setLoading(true);
    try {
      const share = await api.createPublicShare(item.driveId);
      setLivePublicLink(share.driveLink);
      await navigator.clipboard?.writeText(share.driveLink);
      pushToast("Public Google Drive link created and copied", "success");
      onUpdated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to create share link", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleRevoke = async () => {
    setLoading(true);
    try {
      await api.revokePublicShare(item.driveId);
      setLivePublicLink(null);
      pushToast("Public share link revoked", "info");
      onUpdated();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to revoke share link", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-panel"
        style={{ padding: 24, maxWidth: 480 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 500 }}>
          Share “{item.name}”
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--as-text-secondary)" }}>
          Public links are served directly via the backend Google Drive link with no external hosting.
        </p>

        {livePublicLink ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--as-success)" }}>
              <Globe size={16} />
              <span>Anyone on the internet with the link can view</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="text"
                readOnly
                value={livePublicLink}
                className="field-input"
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={async () => {
                  await navigator.clipboard?.writeText(livePublicLink || "");
                  pushToast("Link copied to clipboard", "success");
                }}
              >
                <Copy size={15} />
                <span>Copy</span>
              </button>
            </div>
            {canMutate && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loading}
                onClick={() => void handleRevoke()}
                style={{ alignSelf: "flex-start", color: "var(--as-danger)" }}
              >
                <Link2Off size={15} />
                <span>Disable public link</span>
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {canMutate ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={loading}
                onClick={() => void handleGenerate()}
              >
                <Globe size={16} />
                <span>{loading ? "Creating link…" : "Create public Google Drive link"}</span>
              </button>
            ) : (
              <div style={{ fontSize: 13, color: "var(--as-text-muted)" }}>
                Only the uploader or an administrator can publish or revoke public links for this item.
                {shareUrl && (
                  <div style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(shareUrl);
                        pushToast("Drive link copied", "success");
                      }}
                    >
                      <Copy size={14} />
                      <span>Copy internal Drive URL</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
