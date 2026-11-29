import { CheckCircle2, ChevronDown, ChevronUp, Pause, Play, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { useTransfer } from "../../context/TransferContext";
import { formatBytes } from "../../utils/format";

export function TransferTray() {
  const { tasks, pauseTask, resumeTask, retryTask, cancelTask, clearCompleted } =
    useTransfer();
  const [collapsed, setCollapsed] = useState(false);

  if (tasks.length === 0) return null;

  const activeCount = tasks.filter(
    (t) => t.status === "queued" || t.status === "uploading"
  ).length;
  const pausedCount = tasks.filter((t) => t.status === "paused").length;
  const errorCount = tasks.filter((t) => t.status === "error").length;

  const headerLabel =
    activeCount > 0
      ? `Uploading ${activeCount} item${activeCount > 1 ? "s" : ""}`
      : pausedCount > 0
        ? `${pausedCount} upload${pausedCount > 1 ? "s" : ""} paused`
        : errorCount > 0
          ? `${errorCount} upload${errorCount > 1 ? "s" : ""} failed`
          : `${tasks.length} upload${tasks.length > 1 ? "s" : ""} finished`;

  return (
    <section
      aria-label="Upload progress tray"
      style={{
        position: "fixed",
        right: 20,
        bottom: 20,
        width: 344,
        maxWidth: "calc(100vw - 32px)",
        background: "var(--as-bg-surface)",
        border: "1px solid var(--as-border-strong)",
        borderRadius: "var(--as-radius-lg)",
        boxShadow: "var(--as-shadow-lg)",
        zIndex: 65,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          height: 44,
          padding: "0 14px",
          background: "var(--as-primary)",
          color: "var(--as-on-primary)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 13,
          fontWeight: 500,
        }}
      >
        <span>{headerLabel}</span>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand upload tray" : "Collapse upload tray"}
            style={{
              background: "transparent",
              border: "none",
              color: "#ffffff",
              padding: 4,
              display: "flex",
            }}
          >
            {collapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
          <button
            type="button"
            onClick={clearCompleted}
            aria-label="Clear completed uploads"
            style={{
              background: "transparent",
              border: "none",
              color: "#ffffff",
              padding: 4,
              display: "flex",
            }}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div style={{ maxHeight: 260, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          {tasks.map((task) => {
            const pct =
              task.totalBytes > 0
                ? Math.min(100, Math.round((task.uploadedBytes / task.totalBytes) * 100))
                : task.status === "completed"
                  ? 100
                  : 0;

            return (
              <div
                key={task.id}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--as-border)",
                  background: "var(--as-bg-rail)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span
                    title={task.relativePath}
                    style={{
                      flex: 1,
                      fontSize: 12,
                      fontWeight: 500,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {task.file.name}
                  </span>
                  <span className="tabular-nums" style={{ fontSize: 11, color: "var(--as-text-muted)" }}>
                    {pct}%
                  </span>
                  {task.status === "uploading" && (
                    <button
                      type="button"
                      onClick={() => pauseTask(task.id)}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      aria-label="Pause upload"
                    >
                      <Pause size={13} />
                    </button>
                  )}
                  {task.status === "paused" && (
                    <button
                      type="button"
                      onClick={() => resumeTask(task.id)}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      aria-label="Resume upload"
                    >
                      <Play size={13} />
                    </button>
                  )}
                  {task.status === "error" && (
                    <button
                      type="button"
                      onClick={() => retryTask(task.id)}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      aria-label="Retry upload"
                    >
                      <RefreshCw size={13} />
                    </button>
                  )}
                  {task.status === "completed" ? (
                    <CheckCircle2 size={15} style={{ color: "var(--as-success)" }} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => cancelTask(task.id)}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      aria-label="Cancel upload"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div
                  style={{
                    height: 3,
                    marginTop: 6,
                    borderRadius: 2,
                    background: "var(--as-border)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      background:
                        task.status === "error"
                          ? "var(--as-danger)"
                          : task.status === "completed"
                            ? "var(--as-success)"
                            : "var(--as-primary)",
                      transition: "width 140ms var(--as-ease)",
                    }}
                  />
                </div>

                <div
                  className="tabular-nums"
                  style={{
                    marginTop: 4,
                    fontSize: 11,
                    color: task.status === "error" ? "var(--as-danger)" : "var(--as-text-muted)",
                  }}
                >
                  {task.status === "error"
                    ? task.errorMessage || "Upload failed"
                    : `${formatBytes(task.uploadedBytes)} / ${formatBytes(task.totalBytes)}`}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
