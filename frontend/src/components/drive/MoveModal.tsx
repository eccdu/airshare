import { ChevronRight, Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import type { BreadcrumbSegment, DriveItem } from "../../types/api";

interface MoveModalProps {
  items: DriveItem[];
  open: boolean;
  onClose: () => void;
  onMove: (targetFolderId: string) => Promise<void>;
}

export function MoveModal({ items, open, onClose, onMove }: MoveModalProps) {
  const { api } = useAuth();
  const [browseFolderId, setBrowseFolderId] = useState("root");

  useEffect(() => {
    if (open) {
      setBrowseFolderId("root");
    }
  }, [open]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbSegment[]>([]);
  const [folders, setFolders] = useState<DriveItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [moving, setMoving] = useState(false);

  const movingIds = new Set(items.map((i) => i.driveId));

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    api
      .listFolderChildren(browseFolderId, { sort: "name", order: "asc", limit: 200 })
      .then((res) => {
        if (!active) return;
        setBreadcrumbs(res.breadcrumbs);
        setFolders(
          res.items.filter((i) => i.isFolder && !movingIds.has(i.driveId))
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, browseFolderId, open]);

  if (!open) return null;

  const currentId = breadcrumbs[breadcrumbs.length - 1]?.id || browseFolderId;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-panel"
        style={{ padding: 20, maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ margin: "0 0 12px", fontSize: 17, fontWeight: 500 }}>
          Move {items.length} item{items.length > 1 ? "s" : ""}
        </h2>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, marginBottom: 12 }}>
          {breadcrumbs.map((seg, i) => (
            <div key={seg.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {i > 0 && <ChevronRight size={14} />}
              <button
                type="button"
                className="btn-ghost"
                style={{
                  border: "none",
                  borderRadius: 6,
                  padding: "4px 8px",
                  fontSize: 13,
                  fontWeight: i === breadcrumbs.length - 1 ? 500 : 400,
                }}
                onClick={() => setBrowseFolderId(seg.id)}
              >
                {seg.name}
              </button>
            </div>
          ))}
        </div>

        <div
          style={{
            height: 240,
            overflowY: "auto",
            border: "1px solid var(--as-border)",
            borderRadius: "var(--as-radius-md)",
            padding: 6,
          }}
        >
          {loading ? (
            <div style={{ padding: 16, fontSize: 13, color: "var(--as-text-muted)" }}>
              Loading folders…
            </div>
          ) : folders.length === 0 ? (
            <div style={{ padding: 16, fontSize: 13, color: "var(--as-text-muted)" }}>
              No subfolders here
            </div>
          ) : (
            folders.map((folder) => (
              <button
                key={folder.driveId}
                type="button"
                onDoubleClick={() => setBrowseFolderId(folder.driveId)}
                onClick={() => setBrowseFolderId(folder.driveId)}
                className="btn-ghost"
                style={{
                  width: "100%",
                  height: 36,
                  border: "none",
                  borderRadius: 6,
                  padding: "0 10px",
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 13,
                  textAlign: "left",
                }}
              >
                <Folder size={16} strokeWidth={1.6} style={{ color: "var(--as-primary)" }} />
                <span>{folder.name}</span>
              </button>
            ))
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={moving}
            onClick={async () => {
              setMoving(true);
              try {
                await onMove(currentId);
                onClose();
              } finally {
                setMoving(false);
              }
            }}
          >
            {moving ? "Moving…" : "Move here"}
          </button>
        </div>
      </div>
    </div>
  );
}
