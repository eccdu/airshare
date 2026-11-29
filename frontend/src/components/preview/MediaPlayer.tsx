import {
  AlertCircle,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import type { DriveItem } from "../../types/api";
import { formatBytes } from "../../utils/format";

interface MediaPlayerProps {
  item: DriveItem;
  url: string;
  downloadUrl?: string | null;
  isVideo: boolean;
}

interface QualityOption {
  id: string;
  label: string;
  sublabel?: string;
  driveId?: string;
  isDriveEmbed?: boolean;
}

function srtToVtt(srtText: string): string {
  const converted = srtText
    .replace(/\r+/g, "")
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${converted}`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function resolutionLabel(height: number): string {
  if (!Number.isFinite(height) || height <= 0) return "Original";
  if (height >= 2100) return "2160p (Original)";
  if (height >= 1400) return "1440p (Original)";
  if (height >= 1000) return "1080p (Original)";
  if (height >= 700) return "720p (Original)";
  if (height >= 460) return "480p (Original)";
  return `${height}p (Original)`;
}

export function MediaPlayer({ item, url, downloadUrl, isVideo }: MediaPlayerProps) {
  const { api } = useAuth();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<{ time: number; autoPlay: boolean } | null>(null);

  const [streamSrc, setStreamSrc] = useState(url);
  const [useDriveEmbed, setUseDriveEmbed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [videoHeight, setVideoHeight] = useState(0);
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);
  const [subtitlesOn, setSubtitlesOn] = useState(true);
  const [resumedFrom, setResumedFrom] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hoverTime, setHoverTime] = useState<{ pct: number; time: number } | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([
    { id: "original", label: "Original", sublabel: formatBytes(item.sizeBytes) },
  ]);
  const [selectedQualityId, setSelectedQualityId] = useState("original");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPane, setSettingsPane] = useState<"main" | "quality" | "speed">("main");

  const resumeKey = `airshare_playback:${item.driveId}`;

  useEffect(() => {
    setStreamSrc(url);
    setUseDriveEmbed(false);
    setStreamError(null);
    setBuffering(true);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPct(0);
    setVideoHeight(0);
    setSelectedQualityId("original");
    setSettingsOpen(false);
    setSettingsPane("main");
  }, [url]);

  // Discover sidecar .vtt/.srt subtitles and companion quality files (e.g. Name_720p.mp4, Name_480p.mp4)
  useEffect(() => {
    if (!isVideo) return;
    let cancelled = false;
    const baseName = item.name.replace(/\.[^.]+$/, "").toLowerCase();

    (async () => {
      try {
        const res = await api.listFolderChildren(item.parentId, { limit: 150 });
        if (cancelled) return;

        // 1. Subtitles
        const subFile = res.items.find((f) => {
          if (f.isFolder) return false;
          const lower = f.name.toLowerCase();
          return lower === `${baseName}.vtt` || lower === `${baseName}.srt`;
        });
        if (subFile) {
          const ticket = await api.createStreamTicket(subFile.driveId);
          const subRes = await fetch(api.buildStreamUrl(subFile.driveId, ticket));
          if (subRes.ok && !cancelled) {
            const rawText = await subRes.text();
            const vtt = subFile.name.toLowerCase().endsWith(".srt")
              ? srtToVtt(rawText)
              : rawText;
            setSubtitleUrl(URL.createObjectURL(new Blob([vtt], { type: "text/vtt" })));
            setSubtitlesOn(true);
          }
        }

        // 2. Companion quality encodes in the same folder + optional Drive Adaptive embed if shared
        const variants: QualityOption[] = [
          {
            id: "original",
            label: "Original",
            sublabel: formatBytes(item.sizeBytes),
            driveId: item.driveId,
          },
        ];

        const escaped = baseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const variantRegex = new RegExp(`^${escaped}[._\\s-]*(2160p|1440p|1080p|720p|480p|360p|240p)\\.[^.]+$`, "i");
        const discovered: Array<{ heightNum: number; option: QualityOption }> = [];

        for (const f of res.items) {
          if (f.isFolder || f.driveId === item.driveId) continue;
          const m = f.name.match(variantRegex);
          if (m?.[1]) {
            const qLabel = m[1].toLowerCase();
            discovered.push({
              heightNum: parseInt(qLabel, 10),
              option: {
                id: `var:${f.driveId}`,
                label: qLabel,
                sublabel: formatBytes(f.sizeBytes),
                driveId: f.driveId,
              },
            });
          }
        }

        discovered.sort((a, b) => b.heightNum - a.heightNum);
        for (const d of discovered) variants.push(d.option);

        if (item.publicShareLink) {
          variants.push({
            id: "drive_abr",
            label: "Drive Adaptive (Auto)",
            sublabel: "360p–1080p ABR",
            isDriveEmbed: true,
          });
        }

        if (!cancelled) {
          setQualityOptions(variants);
        }
      } catch {
        // ignore missing sidecar files
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [api, isVideo, item.driveId, item.name, item.parentId, item.publicShareLink, item.sizeBytes]);

  useEffect(() => {
    return () => {
      if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    };
  }, [subtitleUrl]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const v = mediaRef.current as HTMLVideoElement | null;
    if (!v || !v.textTracks || v.textTracks.length === 0) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      const track = v.textTracks[i];
      if (track) track.mode = subtitlesOn && subtitleUrl ? "showing" : "disabled";
    }
  }, [subtitleUrl, subtitlesOn]);

  const scheduleHideControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (playing && !settingsOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2400);
    }
  }, [playing, settingsOpen]);

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch((err) => {
        setStreamError(err instanceof Error ? err.message : "Unable to start playback");
      });
    } else {
      el.pause();
    }
  }, []);

  const seekBy = useCallback((deltaSeconds: number) => {
    const el = mediaRef.current;
    if (!el || !Number.isFinite(el.duration)) return;
    const next = Math.max(0, Math.min(el.duration, el.currentTime + deltaSeconds));
    el.currentTime = next;
    setCurrentTime(next);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const target = stageRef.current || mediaRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void target.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  const reloadStream = useCallback(async () => {
    setStreamError(null);
    setBuffering(true);
    try {
      const ticket = await api.createStreamTicket(item.driveId);
      setStreamSrc(api.buildStreamUrl(item.driveId, ticket));
      mediaRef.current?.load();
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : "Failed to refresh stream ticket");
      setBuffering(false);
    }
  }, [api, item.driveId]);

  const selectQuality = async (opt: QualityOption) => {
    setSelectedQualityId(opt.id);
    setSettingsOpen(false);
    setSettingsPane("main");

    if (opt.isDriveEmbed) {
      mediaRef.current?.pause();
      setUseDriveEmbed(true);
      return;
    }

    const wasPlaying = Boolean(mediaRef.current && !mediaRef.current.paused);
    const savedTime = mediaRef.current?.currentTime ?? currentTime;
    setUseDriveEmbed(false);

    if (opt.driveId) {
      setBuffering(true);
      pendingSeekRef.current = { time: savedTime, autoPlay: wasPlaying };
      try {
        const ticket = await api.createStreamTicket(opt.driveId);
        setStreamSrc(api.buildStreamUrl(opt.driveId, ticket));
      } catch (err) {
        setStreamError(err instanceof Error ? err.message : "Failed to switch quality stream");
        setBuffering(false);
      }
    }
  };

  const handleLoadedMetadata = () => {
    const el = mediaRef.current;
    if (!el) return;
    setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    setBuffering(false);
    setStreamError(null);

    if (isVideo && "videoHeight" in el && el.videoHeight > 0) {
      setVideoHeight(el.videoHeight);
    }

    if (pendingSeekRef.current) {
      const pending = pendingSeekRef.current;
      pendingSeekRef.current = null;
      if (pending.time > 0 && pending.time < el.duration) {
        el.currentTime = pending.time;
        setCurrentTime(pending.time);
      }
      if (pending.autoPlay) {
        void el.play().catch(() => undefined);
      }
      return;
    }

    try {
      const saved = Number(window.localStorage.getItem(resumeKey) || "0");
      if (saved > 5 && Number.isFinite(el.duration) && saved < el.duration - 3) {
        el.currentTime = saved;
        setCurrentTime(saved);
        setResumedFrom(saved);
      }
    } catch {
      // ignore storage errors
    }
  };

  const updateBufferProgress = () => {
    const el = mediaRef.current;
    if (!el || el.duration <= 0 || el.buffered.length === 0) return;
    const end = el.buffered.end(el.buffered.length - 1);
    setBufferedPct(Math.min(100, Math.round((end / el.duration) * 100)));
  };

  const handleTimeUpdate = () => {
    const el = mediaRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
    updateBufferProgress();
    try {
      window.localStorage.setItem(resumeKey, String(Math.floor(el.currentTime)));
    } catch {
      // ignore storage errors
    }
  };

  const handleMediaError = () => {
    const el = mediaRef.current;
    const code = el?.error?.code;
    const reason =
      code === 4
        ? "Unsupported media codec or container, or stream response was rejected."
        : code === 2
          ? "Network error while streaming video chunks."
          : "Video stream could not be decoded.";
    setBuffering(false);
    setPlaying(false);
    setStreamError(reason);
  };

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = mediaRef.current;
    if (!el || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * duration;
    el.currentTime = target;
    setCurrentTime(target);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    switch (e.key.toLowerCase()) {
      case " ":
      case "k":
        e.preventDefault();
        togglePlay();
        break;
      case "arrowleft":
      case "j":
        e.preventDefault();
        seekBy(-10);
        break;
      case "arrowright":
      case "l":
        e.preventDefault();
        seekBy(10);
        break;
      case "m":
        e.preventDefault();
        if (mediaRef.current) {
          mediaRef.current.muted = !mediaRef.current.muted;
          setMuted(mediaRef.current.muted);
        }
        break;
      case "f":
        if (isVideo) {
          e.preventDefault();
          toggleFullscreen();
        }
        break;
    }
  };

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const activeQualityLabel =
    selectedQualityId === "original"
      ? resolutionLabel(videoHeight)
      : qualityOptions.find((q) => q.id === selectedQualityId)?.label || "Original";

  if (!isVideo) {
    return (
      <div
        tabIndex={0}
        onKeyDown={handleKeyDown}
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          width: "100%",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "#0b0f14",
          color: "#ffffff",
          outline: "none",
        }}
      >
        <audio
          ref={mediaRef as React.RefObject<HTMLAudioElement>}
          src={streamSrc}
          preload="auto"
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onProgress={updateBufferProgress}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onError={handleMediaError}
        />

        <div
          style={{
            width: "100%",
            maxWidth: 560,
            padding: 24,
            borderRadius: "var(--as-radius-lg)",
            background: "#151a22",
            border: "1px solid rgba(255,255,255,0.1)",
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 500, wordBreak: "break-word" }}>{item.name}</div>

          {streamError ? (
            <div
              role="alert"
              style={{
                padding: 12,
                borderRadius: 8,
                background: "rgba(220, 38, 38, 0.16)",
                color: "#fca5a5",
                fontSize: 13,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <span>{streamError}</span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 28, fontSize: 12 }}
                onClick={() => void reloadStream()}
              >
                <RefreshCw size={13} />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <>
              <div
                role="slider"
                aria-label="Audio progress"
                aria-valuemin={0}
                aria-valuemax={Math.floor(duration)}
                aria-valuenow={Math.floor(currentTime)}
                onClick={handleScrub}
                style={{
                  position: "relative",
                  height: 6,
                  borderRadius: 3,
                  background: "rgba(255,255,255,0.15)",
                  cursor: "pointer",
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    height: "100%",
                    width: `${bufferedPct}%`,
                    background: "rgba(255,255,255,0.28)",
                    borderRadius: 3,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    height: "100%",
                    width: `${playedPct}%`,
                    background: "#005A7E",
                    borderRadius: 3,
                  }}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    aria-label={playing ? "Pause audio" : "Play audio"}
                    onClick={togglePlay}
                    className="btn btn-primary"
                    style={{ height: 34, width: 34, padding: 0, justifyContent: "center" }}
                  >
                    {playing ? <Pause size={16} /> : <Play size={16} />}
                  </button>
                  <button
                    type="button"
                    aria-label="Back 10 seconds"
                    onClick={() => seekBy(-10)}
                    className="icon-btn"
                    style={{ color: "#e8eaed" }}
                  >
                    <RotateCcw size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label="Forward 10 seconds"
                    onClick={() => seekBy(10)}
                    className="icon-btn"
                    style={{ color: "#e8eaed" }}
                  >
                    <RotateCw size={15} />
                  </button>
                  <span className="tabular-nums" style={{ fontSize: 12, color: "#cbd5e1" }}>
                    {formatDuration(currentTime)} / {formatDuration(duration)}
                  </span>
                </div>

                <select
                  aria-label="Playback speed"
                  value={playbackRate}
                  onChange={(e) => {
                    const rate = Number(e.target.value);
                    setPlaybackRate(rate);
                    if (mediaRef.current) mediaRef.current.playbackRate = rate;
                  }}
                  style={{
                    background: "#1b2430",
                    border: "1px solid rgba(255,255,255,0.2)",
                    borderRadius: 6,
                    padding: "3px 8px",
                    color: "#ffffff",
                    fontSize: 12,
                  }}
                >
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                    <option key={r} value={r}>
                      {r}x
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "#131416",
        color: "#ffffff",
      }}
    >
      {/* Unified Drive Theater Container */}
      <div
        ref={stageRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => {
          if (playing && !settingsOpen) setControlsVisible(false);
        }}
        style={{
          position: "relative",
          width: "100%",
          maxWidth: isFullscreen ? "100%" : 1060,
          height: isFullscreen ? "100%" : "min(78vh, 660px)",
          background: "#000000",
          borderRadius: isFullscreen ? 0 : "var(--as-radius-md)",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 12px 36px rgba(0, 0, 0, 0.55)",
          outline: "none",
        }}
      >
        {useDriveEmbed ? (
          <div style={{ width: "100%", height: "100%", position: "relative" }}>
            <iframe
              title={`Drive Adaptive Player: ${item.name}`}
              src={`https://drive.google.com/file/d/${encodeURIComponent(item.driveId)}/preview`}
              allow="autoplay; fullscreen"
              style={{ width: "100%", height: "100%", border: "none" }}
            />
            <button
              type="button"
              onClick={() => {
                setUseDriveEmbed(false);
                setSelectedQualityId("original");
              }}
              className="btn btn-secondary"
              style={{
                position: "absolute",
                top: 12,
                left: 12,
                height: 30,
                fontSize: 12,
                background: "rgba(20, 22, 25, 0.88)",
                color: "#ffffff",
                borderColor: "rgba(255,255,255,0.2)",
              }}
            >
              Switch back to Direct Stream
            </button>
          </div>
        ) : (
          <>
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              src={streamSrc}
              preload="auto"
              playsInline
              onClick={() => {
                if (settingsOpen) {
                  setSettingsOpen(false);
                } else {
                  togglePlay();
                }
              }}
              onDoubleClick={toggleFullscreen}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
              onProgress={updateBufferProgress}
              onPlay={() => {
                setPlaying(true);
                setBuffering(false);
                scheduleHideControls();
              }}
              onPause={() => {
                setPlaying(false);
                setControlsVisible(true);
              }}
              onEnded={() => {
                setPlaying(false);
                setControlsVisible(true);
              }}
              onWaiting={() => setBuffering(true)}
              onCanPlay={() => setBuffering(false)}
              onError={handleMediaError}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                cursor: "pointer",
                display: "block",
              }}
            >
              {subtitleUrl && (
                <track label="Subtitles" kind="subtitles" src={subtitleUrl} default />
              )}
            </video>

            {/* Center Error Overlay */}
            {streamError && (
              <div
                role="alert"
                style={{
                  position: "absolute",
                  inset: 0,
                  background: "rgba(11, 15, 20, 0.9)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 12,
                  padding: 24,
                  textAlign: "center",
                  zIndex: 6,
                }}
              >
                <AlertCircle size={28} style={{ color: "#f87171" }} />
                <div style={{ maxWidth: 420, fontSize: 14, color: "#fca5a5" }}>{streamError}</div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void reloadStream()}
                    style={{ height: 34, fontSize: 13 }}
                  >
                    <RefreshCw size={14} />
                    <span>Reload stream</span>
                  </button>
                  {downloadUrl && (
                    <a
                      href={downloadUrl}
                      download={item.name}
                      className="btn btn-secondary"
                      style={{ height: 34, fontSize: 13, textDecoration: "none" }}
                    >
                      <Download size={14} />
                      <span>Download file</span>
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Center Play / Buffering Pill */}
            {!streamError && (buffering || !playing) && (
              <button
                type="button"
                aria-label={playing ? "Buffering" : "Play video"}
                onClick={togglePlay}
                style={{
                  position: "absolute",
                  width: 60,
                  height: 60,
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,0.2)",
                  background: "rgba(0, 90, 126, 0.9)",
                  color: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  boxShadow: "0 4px 20px rgba(0, 0, 0, 0.45)",
                  zIndex: 3,
                }}
              >
                {buffering ? (
                  <Loader2 size={24} style={{ animation: "spin 1s linear infinite" }} />
                ) : (
                  <Play size={24} style={{ marginLeft: 3 }} />
                )}
              </button>
            )}

            {resumedFrom !== null && (
              <button
                type="button"
                onClick={() => setResumedFrom(null)}
                style={{
                  position: "absolute",
                  top: 14,
                  left: 14,
                  padding: "4px 10px",
                  borderRadius: 6,
                  background: "rgba(20, 22, 25, 0.85)",
                  border: "1px solid rgba(255,255,255,0.16)",
                  color: "#e2e8f0",
                  fontSize: 11,
                  cursor: "pointer",
                  zIndex: 4,
                }}
              >
                Resumed from {formatDuration(resumedFrom)}
              </button>
            )}

            {/* Settings Popover (Picture in picture / Subtitles / Quality / Speed) */}
            {settingsOpen && (
              <div
                role="menu"
                aria-label="Player settings menu"
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: "absolute",
                  right: 16,
                  bottom: 72,
                  width: 248,
                  borderRadius: 12,
                  background: "rgba(24, 26, 30, 0.96)",
                  border: "1px solid rgba(255, 255, 255, 0.14)",
                  boxShadow: "0 8px 28px rgba(0, 0, 0, 0.6)",
                  padding: 6,
                  zIndex: 7,
                  fontSize: 13,
                }}
              >
                {settingsPane === "main" && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSettingsOpen(false);
                        const v = mediaRef.current as HTMLVideoElement | null;
                        if (v && "requestPictureInPicture" in v) {
                          void v.requestPictureInPicture().catch(() => undefined);
                        }
                      }}
                      className="menu-row-btn"
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: "transparent",
                        color: "#f1f5f9",
                        cursor: "pointer",
                      }}
                    >
                      <PictureInPicture2 size={15} />
                      <span>Picture in picture</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (subtitleUrl) {
                          setSubtitlesOn((s) => !s);
                          setSettingsOpen(false);
                        } else {
                          subInputRef.current?.click();
                        }
                      }}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: "transparent",
                        color: "#f1f5f9",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <Captions size={15} />
                        <span>Subtitles/CC</span>
                      </span>
                      <span style={{ fontSize: 11, color: "#94a3b8" }}>
                        {subtitleUrl ? (subtitlesOn ? "On" : "Off") : "Load"}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      aria-label="Open quality settings"
                      onClick={() => setSettingsPane("quality")}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: "transparent",
                        color: "#f1f5f9",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <SlidersHorizontal size={15} />
                        <span>Quality</span>
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "#94a3b8" }}>
                        <span>{activeQualityLabel}</span>
                        <ChevronRight size={14} />
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      aria-label="Open playback speed"
                      onClick={() => setSettingsPane("speed")}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: "transparent",
                        color: "#f1f5f9",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <RotateCw size={15} />
                        <span>Playback speed</span>
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "#94a3b8" }}>
                        <span className="tabular-nums">{playbackRate === 1 ? "Normal" : `${playbackRate}x`}</span>
                        <ChevronRight size={14} />
                      </span>
                    </button>
                  </>
                )}

                {settingsPane === "quality" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSettingsPane("main")}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "6px 8px 8px",
                        borderRadius: 6,
                        border: "none",
                        borderBottom: "1px solid rgba(255,255,255,0.1)",
                        background: "transparent",
                        color: "#e2e8f0",
                        fontWeight: 500,
                        cursor: "pointer",
                        marginBottom: 4,
                      }}
                    >
                      <ChevronLeft size={15} />
                      <span>Quality</span>
                    </button>

                    {qualityOptions.map((opt) => {
                      const label = opt.id === "original" ? resolutionLabel(videoHeight) : opt.label;
                      const isActive = selectedQualityId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          onClick={() => void selectQuality(opt)}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "8px 10px",
                            borderRadius: 8,
                            border: "none",
                            background: isActive ? "rgba(0, 90, 126, 0.3)" : "transparent",
                            color: "#f8fafc",
                            cursor: "pointer",
                          }}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <Check size={14} style={{ opacity: isActive ? 1 : 0 }} />
                            <span>{label}</span>
                          </span>
                          {opt.sublabel && (
                            <span className="tabular-nums" style={{ fontSize: 11, color: "#94a3b8" }}>
                              {opt.sublabel}
                            </span>
                          )}
                        </button>
                      );
                    })}

                    {qualityOptions.length === 1 && (
                      <div style={{ padding: "6px 10px", fontSize: 11, color: "#94a3b8", lineHeight: 1.4 }}>
                        Google Drive API provides the original source file. Add{" "}
                        <code>_720p</code> / <code>_480p</code> files or create a Share Link for adaptive playback.
                      </div>
                    )}
                  </>
                )}

                {settingsPane === "speed" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSettingsPane("main")}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "6px 8px 8px",
                        borderRadius: 6,
                        border: "none",
                        borderBottom: "1px solid rgba(255,255,255,0.1)",
                        background: "transparent",
                        color: "#e2e8f0",
                        fontWeight: 500,
                        cursor: "pointer",
                        marginBottom: 4,
                      }}
                    >
                      <ChevronLeft size={15} />
                      <span>Playback speed</span>
                    </button>

                    {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => {
                      const isActive = playbackRate === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          onClick={() => {
                            setPlaybackRate(r);
                            if (mediaRef.current) mediaRef.current.playbackRate = r;
                            setSettingsOpen(false);
                            setSettingsPane("main");
                          }}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "7px 10px",
                            borderRadius: 8,
                            border: "none",
                            background: isActive ? "rgba(0, 90, 126, 0.3)" : "transparent",
                            color: "#f8fafc",
                            cursor: "pointer",
                          }}
                        >
                          <Check size={14} style={{ opacity: isActive ? 1 : 0 }} />
                          <span className="tabular-nums">{r === 1 ? "Normal" : `${r}x`}</span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            )}

            {/* Google-Drive-style Floating Pill Controls + Full-Width Scrubber */}
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                padding: "28px 14px 12px",
                background:
                  "linear-gradient(to top, rgba(0,0,0,0.86) 0%, rgba(0,0,0,0.45) 60%, transparent 100%)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                opacity: controlsVisible || !playing || settingsOpen ? 1 : 0,
                pointerEvents: controlsVisible || !playing || settingsOpen ? "auto" : "none",
                transition: "opacity 160ms ease",
                zIndex: 4,
              }}
            >
              {/* Scrubber Bar */}
              <div
                role="slider"
                aria-label="Video progress"
                aria-valuemin={0}
                aria-valuemax={Math.floor(duration)}
                aria-valuenow={Math.floor(currentTime)}
                onClick={handleScrub}
                onMouseMove={(e) => {
                  if (!duration) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setHoverTime({ pct: pct * 100, time: pct * duration });
                }}
                onMouseLeave={() => setHoverTime(null)}
                style={{
                  position: "relative",
                  height: 5,
                  borderRadius: 3,
                  background: "rgba(255,255,255,0.22)",
                  cursor: "pointer",
                }}
              >
                {hoverTime && (
                  <div
                    className="tabular-nums"
                    style={{
                      position: "absolute",
                      bottom: 14,
                      left: `${hoverTime.pct}%`,
                      transform: "translateX(-50%)",
                      padding: "2px 6px",
                      borderRadius: 4,
                      background: "#0f172a",
                      color: "#ffffff",
                      fontSize: 11,
                      pointerEvents: "none",
                    }}
                  >
                    {formatDuration(hoverTime.time)}
                  </div>
                )}
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    height: "100%",
                    width: `${bufferedPct}%`,
                    background: "rgba(255,255,255,0.36)",
                    borderRadius: 3,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    height: "100%",
                    width: `${playedPct}%`,
                    background: "#005A7E",
                    borderRadius: 3,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    top: "50%",
                    left: `${playedPct}%`,
                    transform: "translate(-50%, -50%)",
                    width: 12,
                    height: 12,
                    borderRadius: "50%",
                    background: "#ffffff",
                    boxShadow: "0 1px 4px rgba(0,0,0,0.65)",
                  }}
                />
              </div>

              {/* Floating Pill Groups */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                {/* Left Group: Play Pill + Time Pill */}
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    aria-label={playing ? "Pause video" : "Play video"}
                    onClick={togglePlay}
                    style={{
                      height: 36,
                      padding: "0 14px",
                      borderRadius: 18,
                      border: "1px solid rgba(255,255,255,0.12)",
                      background: "rgba(24, 26, 30, 0.88)",
                      color: "#ffffff",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    {playing ? <Pause size={16} /> : <Play size={16} />}
                  </button>

                  <div
                    style={{
                      height: 36,
                      padding: "0 10px",
                      borderRadius: 18,
                      border: "1px solid rgba(255,255,255,0.12)",
                      background: "rgba(24, 26, 30, 0.88)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: "#e2e8f0", width: 28, height: 28 }}
                      aria-label="Rewind 10 seconds"
                      onClick={() => seekBy(-10)}
                    >
                      <RotateCcw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: "#e2e8f0", width: 28, height: 28 }}
                      aria-label="Forward 10 seconds"
                      onClick={() => seekBy(10)}
                    >
                      <RotateCw size={14} />
                    </button>
                    <span className="tabular-nums" style={{ fontSize: 12, color: "#e8eaed", padding: "0 4px" }}>
                      {formatDuration(currentTime)} / {formatDuration(duration)}
                    </span>
                  </div>
                </div>

                {/* Right Pill Group: Volume, CC, Speed/Quality Gear, Fullscreen */}
                <div
                  style={{
                    height: 36,
                    padding: "0 10px",
                    borderRadius: 18,
                    border: "1px solid rgba(255,255,255,0.12)",
                    background: "rgba(24, 26, 30, 0.88)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ color: "#e2e8f0", width: 28, height: 28 }}
                    aria-label={muted ? "Unmute" : "Mute"}
                    onClick={() => {
                      const el = mediaRef.current;
                      if (!el) return;
                      el.muted = !el.muted;
                      setMuted(el.muted);
                    }}
                  >
                    {muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  </button>

                  <input
                    type="range"
                    aria-label="Volume"
                    className="hide-sm"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      const nextVol = Number(e.target.value);
                      setVolume(nextVol);
                      if (mediaRef.current) {
                        mediaRef.current.volume = nextVol;
                        mediaRef.current.muted = nextVol === 0;
                        setMuted(nextVol === 0);
                      }
                    }}
                    style={{ width: 60, accentColor: "#005A7E", cursor: "pointer", marginRight: 2 }}
                  />

                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={subtitleUrl ? (subtitlesOn ? "Disable subtitles" : "Enable subtitles") : "Load subtitle file"}
                    onClick={() => {
                      if (subtitleUrl) setSubtitlesOn((s) => !s);
                      else subInputRef.current?.click();
                    }}
                    style={{ color: subtitleUrl && subtitlesOn ? "#38bdf8" : "#e2e8f0", width: 28, height: 28 }}
                  >
                    <Captions size={15} />
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Upload subtitle file"
                    title="Upload .vtt or .srt subtitles"
                    onClick={() => subInputRef.current?.click()}
                    style={{ color: "#94a3b8", width: 26, height: 28 }}
                  >
                    <Upload size={13} />
                  </button>
                  <input
                    ref={subInputRef}
                    type="file"
                    accept=".vtt,.srt"
                    hidden
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const text = await file.text();
                      const vtt = file.name.toLowerCase().endsWith(".srt")
                        ? srtToVtt(text)
                        : text;
                      setSubtitleUrl(URL.createObjectURL(new Blob([vtt], { type: "text/vtt" })));
                      setSubtitlesOn(true);
                    }}
                  />

                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Playback settings"
                    aria-expanded={settingsOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSettingsOpen((o) => !o);
                      setSettingsPane("main");
                    }}
                    style={{ color: settingsOpen ? "#ffffff" : "#e2e8f0", width: 28, height: 28 }}
                  >
                    <Settings size={15} />
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Picture in Picture"
                    onClick={() => {
                      const v = mediaRef.current as HTMLVideoElement | null;
                      if (v && "requestPictureInPicture" in v) {
                        void v.requestPictureInPicture().catch(() => undefined);
                      }
                    }}
                    style={{ color: "#e2e8f0", width: 28, height: 28 }}
                  >
                    <PictureInPicture2 size={14} />
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    onClick={toggleFullscreen}
                    style={{ color: "#e2e8f0", width: 28, height: 28 }}
                  >
                    {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
