import { RotateCcw } from "lucide-react";

export interface SearchFilters {
  category: string;
  extension: string;
  owner: string;
  dateFrom: string;
  dateTo: string;
  scopeCurrentFolder: boolean;
}

interface SearchFilterBarProps {
  open: boolean;
  filters: SearchFilters;
  onChange: (next: SearchFilters) => void;
  onReset: () => void;
}

export function SearchFilterBar({
  open,
  filters,
  onChange,
  onReset,
}: SearchFilterBarProps) {
  if (!open) return null;

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
        gap: 10,
        padding: "12px 16px",
        background: "var(--as-bg-rail)",
        borderBottom: "1px solid var(--as-border)",
        alignItems: "end",
      }}
    >
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
        <span style={{ color: "var(--as-text-secondary)" }}>File type</span>
        <select
          value={filters.category}
          onChange={(e) => onChange({ ...filters, category: e.target.value })}
          className="field-input"
          style={{ height: 34 }}
        >
          <option value="">Any type</option>
          <option value="folder">Folders</option>
          <option value="pdf">PDF</option>
          <option value="word">Word</option>
          <option value="excel">Excel & CSV</option>
          <option value="powerpoint">PowerPoint</option>
          <option value="image">Images & SVG</option>
          <option value="video">Video</option>
          <option value="audio">Audio</option>
          <option value="text">Text & Code</option>
          <option value="archive">ZIP Archives</option>
          <option value="cad">CAD Models</option>
        </select>
      </label>

      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
        <span style={{ color: "var(--as-text-secondary)" }}>Extension</span>
        <input
          type="text"
          value={filters.extension}
          onChange={(e) => onChange({ ...filters, extension: e.target.value })}
          placeholder="e.g. pdf, docx"
          className="field-input"
          style={{ height: 34 }}
        />
      </label>

      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
        <span style={{ color: "var(--as-text-secondary)" }}>Uploader email</span>
        <input
          type="text"
          value={filters.owner}
          onChange={(e) => onChange({ ...filters, owner: e.target.value })}
          placeholder="user@econ.du.ac.bd"
          className="field-input"
          style={{ height: 34 }}
        />
      </label>

      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
        <span style={{ color: "var(--as-text-secondary)" }}>Modified from</span>
        <input
          type="date"
          value={filters.dateFrom}
          onChange={(e) => onChange({ ...filters, dateFrom: e.target.value })}
          className="field-input"
          style={{ height: 34 }}
        />
      </label>

      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
        <span style={{ color: "var(--as-text-secondary)" }}>Modified to</span>
        <input
          type="date"
          value={filters.dateTo}
          onChange={(e) => onChange({ ...filters, dateTo: e.target.value })}
          className="field-input"
          style={{ height: 34 }}
        />
      </label>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, height: 34 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={filters.scopeCurrentFolder}
            onChange={(e) =>
              onChange({ ...filters, scopeCurrentFolder: e.target.checked })
            }
            style={{ accentColor: "var(--as-primary)" }}
          />
          <span>Current folder</span>
        </label>

        <button
          type="button"
          onClick={onReset}
          className="btn btn-secondary"
          style={{ height: 32, padding: "0 10px", fontSize: 12 }}
        >
          <RotateCcw size={13} strokeWidth={1.5} />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
}
