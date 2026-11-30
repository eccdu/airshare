import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Pause,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTransfer } from "../../context/TransferContext";
import { formatBytes, formatCountdown, formatEta, formatSpeed } from "../../utils/format";

function speedMeterFillPct(bytesPerSec: number): number {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return 0;
  const logVal = Math.log10(Math.max(1024, bytesPerSec));
  const minLog = 4.0; // 10 KB/s
  const maxLog = 7.8; // ~63 MB/s
  return Math.max(8, Math.min(100, Math.round(((logVal - minLog) / (maxLog - minLog)) * 100)));
}

/**
 * Smooth 1-second live countdown ticker anchored to the latest cumulative batch ETA.
 * Re-anchors whenever fresh throughput / remaining-byte samples arrive so it never drifts.
 */
function useLiveCountdown(rawEtaSeconds: number | null, isActive: boolean): number | null {
  const anchorRef = useRef<{ eta: number; at: number } | null>(null);
  const [displayed, setDisplayed] = useState<number | null>(rawEtaSeconds);

  useEffect(() => {
    if (!isActive || rawEtaSeconds === null || !Number.isFinite(rawEtaSeconds)) {
      anchorRef.current = null;
      setDisplayed(null);
      return;
    }
    const now = Date.now();
    anchorRef.current = { eta: rawEtaSeconds, at: now };
    setDisplayed(Math.max(1, Math.ceil(rawEtaSeconds)));
  }, [rawEtaSeconds, isActive]);

  useEffect(() => {
    if (!isActive) return;
    const id = window.setInterval(() => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const elapsedSec = (Date.now() - anchor.at) / 1000;
      const next = Math.max(1, Math.ceil(anchor.eta - elapsedSec));
      setDisplayed(next);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isActive]);

  return displayed;
}

export function TransferTray() {
  const {
    tasks,
    uploadEtaSeconds,
    downloadEtaSeconds,
    pauseTask,
    resumeTask,
    retryTask,
    cancelTask,
    clearCompleted,
  } = useTransfer();
  const [collapsed, setCollapsed] = useState(false);

  const activeUploads = tasks.filter(
    (t) => t.direction === "upload" && (t.status === "queued" || t.status === "uploading")
  );
  const activeDownloads = tasks.filter(
    (t) => t.direction === "download" && (t.status === "queued" || t.status === "downloading")
  );

  const uploadCountdownSec = useLiveCountdown(uploadEtaSeconds, activeUploads.length > 0);
  const downloadCountdownSec = useLiveCountdown(downloadEtaSeconds, activeDownloads.length > 0);

  if (tasks.length === 0) return null;

  const pausedCount = tasks.filter((t) => t.status === "paused").length;
  const errorCount = tasks.filter((t) => t.status === "error").length;

  const liveUploadSpeed = activeUploads.reduce((sum, t) => sum + (t.speedBytesPerSec || 0), 0);
  const liveDownloadSpeed = activeDownloads.reduce((sum, t) => sum + (t.speedBytesPerSec || 0), 0);

  const headerLabel =
    activeUploads.length > 0 && activeDownloads.length > 0
      ? `Transferring ${activeUploads.length + activeDownloads.length} items`
      : activeUploads.length > 0
        ? `Uploading ${activeUploads.length} item${activeUploads.length > 1 ? "s" : ""}`
        : activeDownloads.length > 0
          ? `Downloading ${activeDownloads.length} item${activeDownloads.length > 1 ? "s" : ""}`
          : pausedCount > 0
            ? `${pausedCount} transfer${pausedCount > 1 ? "s" : ""} paused`
            : errorCount > 0
              ? `${errorCount} transfer${errorCount > 1 ? "s" : ""} failed`
              : `${tasks.length} transfer${tasks.length > 1 ? "s" : ""} finished`;

  const uploadFillPct = speedMeterFillPct(liveUploadSpeed);
  const downloadFillPct = speedMeterFillPct(liveDownloadSpeed);

  return (
    <section
      aria-label="Transfer progress and speed tray"
      style={{
        position: "fixed",
        right: 20,
        bottom: 20,
        width: 372,
        maxWidth: "calc(100vw - 32px)",
        background: "var(--as-bg-surface)",
        border: "1px solid var(--as-border-strong)",
        borderRadius: "var(--as-radius-lg)",
        boxShadow: "var(--as-shadow-lg)",
        zIndex: 96,
        overflow: "hidden",
      }}
    >
      {/* Header Bar */}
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
            aria-label={collapsed ? "Expand transfer tray" : "Collapse transfer tray"}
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
            aria-label="Clear completed transfers"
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

      {/* Live Upload & Download Speed Meters + Cumulative Batch ETA Countdowns */}
      <div
        role="region"
        aria-label="Transfer speed meters"
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          borderBottom: "1px solid var(--as-border)",
          background: "var(--as-bg-rail)",
        }}
      >
        {/* Upload Meter + Cumulative ETA */}
        <div
          style={{
            padding: "8px 12px",
            borderRight: "1px solid var(--as-border)",
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 11,
                color: "var(--as-text-muted)",
              }}
            >
              <ArrowUp size={12} strokeWidth={1.8} style={{ color: "var(--as-primary)" }} />
              <span>Upload</span>
            </span>
            <span
              data-testid="upload-speed-meter"
              className="tabular-nums"
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: liveUploadSpeed > 0 ? "var(--as-text-primary)" : "var(--as-text-muted)",
              }}
            >
              {formatSpeed(liveUploadSpeed)}
            </span>
          </div>
          <div
            style={{
              height: 3,
              borderRadius: 2,
              background: "var(--as-border)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${uploadFillPct}%`,
                height: "100%",
                background: "var(--as-primary)",
                transition: "width 180ms var(--as-ease)",
              }}
            />
          </div>
          <div
            className="tabular-nums"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              fontSize: 11,
              color:
                uploadCountdownSec !== null
                  ? "var(--as-text-secondary)"
                  : "var(--as-text-muted)",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Clock size={11} strokeWidth={1.6} />
              <span data-testid="upload-eta-countdown">
                {activeUploads.length > 0
                  ? `ETA ${formatCountdown(uploadCountdownSec)}`
                  : "ETA --:--"}
              </span>
            </span>
            {activeUploads.length > 0 && (
              <span style={{ fontSize: 10, color: "var(--as-text-muted)" }}>
                {activeUploads.length} left
              </span>
            )}
          </div>
        </div>

        {/* Download Meter + Cumulative ETA */}
        <div
          style={{
            padding: "8px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 11,
                color: "var(--as-text-muted)",
              }}
            >
              <ArrowDown size={12} strokeWidth={1.8} style={{ color: "var(--as-success)" }} />
              <span>Download</span>
            </span>
            <span
              data-testid="download-speed-meter"
              className="tabular-nums"
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: liveDownloadSpeed > 0 ? "var(--as-text-primary)" : "var(--as-text-muted)",
              }}
            >
              {formatSpeed(liveDownloadSpeed)}
            </span>
          </div>
          <div
            style={{
              height: 3,
              borderRadius: 2,
              background: "var(--as-border)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${downloadFillPct}%`,
                height: "100%",
                background: "var(--as-success)",
                transition: "width 180ms var(--as-ease)",
              }}
            />
          </div>
          <div
            className="tabular-nums"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              fontSize: 11,
              color:
                downloadCountdownSec !== null
                  ? "var(--as-text-secondary)"
                  : "var(--as-text-muted)",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Clock size={11} strokeWidth={1.6} />
              <span data-testid="download-eta-countdown">
                {activeDownloads.length > 0
                  ? `ETA ${formatCountdown(downloadCountdownSec)}`
                  : "ETA --:--"}
              </span>
            </span>
            {activeDownloads.length > 0 && (
              <span style={{ fontSize: 10, color: "var(--as-text-muted)" }}>
                {activeDownloads.length} left
              </span>
            )}
          </div>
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
            const isUpload = task.direction === "upload";
            const isActive = task.status === "uploading" || task.status === "downloading";
            const etaText = isActive ? formatEta(task.etaSeconds) : "";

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
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {isUpload ? (
                    <ArrowUp size={13} strokeWidth={1.8} style={{ color: "var(--as-primary)", flexShrink: 0 }} />
                  ) : (
                    <ArrowDown size={13} strokeWidth={1.8} style={{ color: "var(--as-success)", flexShrink: 0 }} />
                  )}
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
                    {task.fileName}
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
                      aria-label={isUpload ? "Retry upload" : "Retry download"}
                    >
                      <RefreshCw size={13} />
                    </button>
                  )}
                  {task.status === "completed" ? (
                    <CheckCircle2 size={15} style={{ color: "var(--as-success)", flexShrink: 0 }} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => cancelTask(task.id)}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      aria-label={isUpload ? "Cancel upload" : "Cancel download"}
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
                          : task.status === "completed" || !isUpload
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
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    color: task.status === "error" ? "var(--as-danger)" : "var(--as-text-muted)",
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {task.status === "error"
                      ? task.errorMessage || (isUpload ? "Upload failed" : "Download failed")
                      : `${formatBytes(task.uploadedBytes)} / ${formatBytes(task.totalBytes)}`}
                  </span>
                  {isActive && task.speedBytesPerSec > 0 && (
                    <span style={{ whiteSpace: "nowrap", color: "var(--as-text-secondary)" }}>
                      {formatSpeed(task.speedBytesPerSec)}
                      {etaText ? ` · ${etaText}` : ""}
                    </span>
                  )}
                  {task.status === "completed" &&
                    task.avgSpeedBytesPerSec !== undefined &&
                    task.avgSpeedBytesPerSec > 0 && (
                      <span style={{ whiteSpace: "nowrap" }}>
                        Avg {formatSpeed(task.avgSpeedBytesPerSec)}
                      </span>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
