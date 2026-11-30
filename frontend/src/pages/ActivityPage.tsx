import { ArrowLeft, Download, Edit3, Folder, File, HardDrive, Shield, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import type { ActivityEvent } from "../types/api";
import { formatDateTime } from "../utils/format";
import { Footer } from "../components/layout/Footer";

const FILTERS = [
  { id: "", label: "All activity" },
  { id: "upload", label: "Recently Uploaded" },
  { id: "modify", label: "Recently Modified" },
  { id: "download", label: "Recent Downloads" },
];

export function ActivityPage({ onOpenAdminPanel }: { onOpenAdminPanel: () => void }) {
  const { api } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState("");
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listActivity(filter || undefined)
      .then((list) => {
        if (active) setEvents(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, filter]);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--as-bg-app)" }}>
      <header
        style={{
          height: "var(--as-topbar-height)",
          padding: "0 20px",
          background: "var(--as-bg-surface)",
          borderBottom: "1px solid var(--as-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 34 }}
            onClick={() => navigate("/drive/root")}
          >
            <ArrowLeft size={15} />
            <span>Back to Home</span>
          </button>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 500 }}>Activity Feed</h1>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <a
            href="https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary"
            title="Open AirShare folder in Google Drive"
            style={{ height: 34, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
          >
            <HardDrive size={15} strokeWidth={1.6} />
            <span>Google Drive</span>
          </a>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 34, padding: "0 12px", fontSize: 12 }}
            onClick={onOpenAdminPanel}
          >
            <Shield size={15} strokeWidth={1.6} />
            <span>Admin Panel</span>
          </button>
        </div>
      </header>

      <main style={{ flex: 1, overflowY: "auto", padding: 24 }}>
        <div style={{ maxWidth: 960, margin: "0 auto" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {FILTERS.map((f) => (
              <button
                key={f.id || "all"}
                type="button"
                onClick={() => setFilter(f.id)}
                className={filter === f.id ? "btn btn-primary" : "btn btn-secondary"}
                style={{ height: 34, fontSize: 12 }}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div
            style={{
              background: "var(--as-bg-surface)",
              border: "1px solid var(--as-border)",
              borderRadius: "var(--as-radius-md)",
              overflow: "hidden",
            }}
          >
            {loading ? (
              <div style={{ padding: 24, color: "var(--as-text-muted)" }}>Loading activity…</div>
            ) : events.length === 0 ? (
              <div style={{ padding: 32, color: "var(--as-text-muted)", textAlign: "center" }}>
                No activity recorded yet.
              </div>
            ) : (
              events.map((ev) => {
                const ActionIcon =
                  ev.eventType === "upload"
                    ? Upload
                    : ev.eventType === "download"
                      ? Download
                      : Edit3;

                return (
                  <div
                    key={ev.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--as-border)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      {ev.isFolder ? (
                        <Folder size={18} style={{ color: "var(--as-primary)", flexShrink: 0 }} />
                      ) : (
                        <File size={18} style={{ color: "var(--as-text-secondary)", flexShrink: 0 }} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ev.itemName}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--as-text-secondary)", display: "flex", alignItems: "center", gap: 6 }}>
                          <ActionIcon size={12} />
                          <span>
                            {ev.eventType} by {ev.actorEmail}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className="tabular-nums" style={{ fontSize: 12, color: "var(--as-text-muted)", flexShrink: 0 }}>
                      {formatDateTime(ev.createdAt)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
