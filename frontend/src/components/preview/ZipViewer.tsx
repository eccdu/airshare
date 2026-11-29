import JSZip from "jszip";
import { Download, FileArchive, Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { formatBytes } from "../../utils/format";

interface ZipEntryRow {
  path: string;
  dir: boolean;
  size: number;
  entry: JSZip.JSZipObject;
}

export function ZipViewer({ url }: { url: string }) {
  const [entries, setEntries] = useState<ZipEntryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(url)
      .then(async (r) => {
        if (!r.ok) {
          let msg = `Failed to load archive (${r.status})`;
          try {
            const parsed = (await r.json()) as { error?: string };
            if (parsed.error) msg = parsed.error;
          } catch {
            // Non-JSON error body
          }
          throw new Error(msg);
        }
        return r.arrayBuffer();
      })
      .then((buf) => JSZip.loadAsync(buf))
      .then((zip) => {
        if (cancelled) return;
        const rows: ZipEntryRow[] = Object.values(zip.files).map((entry) => ({
          path: entry.name,
          dir: entry.dir,
          size: (entry as JSZip.JSZipObject & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0,
          entry,
        }));
        setEntries(rows.sort((a, b) => a.path.localeCompare(b.path)));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Unable to read ZIP");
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
        Reading ZIP archive…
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

  return (
    <div style={{ flex: 1, overflowY: "auto", padding: 20, background: "var(--as-bg-app)" }}>
      <div
        style={{
          maxWidth: 760,
          margin: "0 auto",
          background: "var(--as-bg-surface)",
          border: "1px solid var(--as-border)",
          borderRadius: "var(--as-radius-md)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "10px 14px",
            borderBottom: "1px solid var(--as-border)",
            background: "var(--as-bg-rail)",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          Archive contents ({entries.length} entries)
        </div>
        {entries.map((row) => (
          <div
            key={row.path}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              padding: "8px 14px",
              borderBottom: "1px solid var(--as-border)",
              fontSize: 13,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {row.dir ? <Folder size={15} /> : <FileArchive size={15} />}
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {row.path}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className="tabular-nums" style={{ fontSize: 12, color: "var(--as-text-muted)" }}>
                {row.dir ? "Folder" : formatBytes(row.size)}
              </span>
              {!row.dir && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 28, padding: "0 10px", fontSize: 12 }}
                  onClick={async () => {
                    const blob = await row.entry.async("blob");
                    const dl = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = dl;
                    a.download = row.path.split("/").pop() || "entry";
                    a.click();
                    URL.revokeObjectURL(dl);
                  }}
                >
                  <Download size={13} />
                  <span>Extract</span>
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
