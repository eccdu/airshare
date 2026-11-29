import { useState } from "react";
import { useTransfer } from "../../context/TransferContext";

export function ConflictModal() {
  const { conflictPrompt } = useTransfer();
  const [applyAll, setApplyAll] = useState(false);

  if (!conflictPrompt) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
      <div className="modal-panel" style={{ padding: 24 }}>
        <h2 id="conflict-title" style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 500 }}>
          Duplicate file detected
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--as-text-secondary)" }}>
          <strong>{conflictPrompt.fileName}</strong> already exists in this folder.
          {!conflictPrompt.canOverwrite &&
            " You cannot replace this file because it was uploaded by another user or pre-existed in Drive."}
        </p>

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBottom: 20,
            fontSize: 13,
            color: "var(--as-text-secondary)",
          }}
        >
          <input
            type="checkbox"
            checked={applyAll}
            onChange={(e) => setApplyAll(e.target.checked)}
            style={{ accentColor: "var(--as-primary)" }}
          />
          <span>Apply this choice to remaining conflicts</span>
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => conflictPrompt.resolve({ policy: "skip", applyAll })}
          >
            Skip
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => conflictPrompt.resolve({ policy: "keep_both", applyAll })}
          >
            Keep as separate file
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!conflictPrompt.canOverwrite}
            onClick={() => conflictPrompt.resolve({ policy: "overwrite", applyAll })}
          >
            Replace existing
          </button>
        </div>
      </div>
    </div>
  );
}
