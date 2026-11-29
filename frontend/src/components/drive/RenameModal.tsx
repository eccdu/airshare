import { useEffect, useState } from "react";
import type { DriveItem } from "../../types/api";

interface RenameModalProps {
  item: DriveItem | null;
  onClose: () => void;
  onRename: (driveId: string, newName: string) => Promise<void>;
}

export function RenameModal({ item, onClose, onRename }: RenameModalProps) {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setName(item?.name || "");
  }, [item]);

  if (!item) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onRename(item.driveId, name.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <form
        className="modal-panel"
        style={{ padding: 24, maxWidth: 420 }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <h2 style={{ margin: "0 0 14px", fontSize: 17, fontWeight: 500 }}>Rename</h2>
        <input
          type="text"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="field-input"
          aria-label="New item name"
        />
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting || !name.trim()}>
            {submitting ? "Saving…" : "OK"}
          </button>
        </div>
      </form>
    </div>
  );
}
