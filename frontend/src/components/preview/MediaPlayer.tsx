import {
  AlertCircle,
  Captions,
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
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import type { DriveItem } from "../../types/api";

interface MediaPlayerProps {
  item: DriveItem;
  url: string;
  downloadUrl?: string | null;
  isVideo: boolean;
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

export function MediaPlayer({ item, url, downloadUrl, isVideo }: MediaPlayerProps) {
  const { api } = useAuth();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [streamSrc, setStreamSrc] = useState(url);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);
  const [subtitlesOn, setSubtitlesOn] = useState(true);
  const [resumedFrom, setResumedFrom] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hoverTime, setHoverTime] = useState<{ pct: number; time: number } | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const resumeKey = `airshare_playback:${item.driveId}`;

  useEffect(() => {
    setStreamSrc(url);
    setStreamError(null);
    setBuffering(true);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPct(0);
  }, [url]);

  // Auto-discover matching sidecar .vtt or .srt subtitle in the same Drive folder
  useEffect(() => {
    if (!isVideo) return;
    let cancelled = false;
    const baseName = item.name.replace(/\.[^.]+$/, "").toLowerCase();

    (async () => {
      try {
        const res = await api.listFolderChildren(item.parentId, { limit: 150 });
        const subFile = res.items.find((f) => {
          if (f.isFolder) return false;
          const lower = f.name.toLowerCase();
          return lower === `${baseName}.vtt` || lower === `${baseName}.srt`;
        });
        if (!subFile || cancelled) return;
        const ticket = await api.createStreamTicket(subFile.driveId);
        const subRes = await fetch(api.buildStreamUrl(subFile.driveId, ticket));
        if (!subRes.ok) return;
        const rawText = await subRes.text();
        if (cancelled) return;
        const vtt = subFile.name.toLowerCase().endsWith(".srt")
          ? srtToVtt(rawText)
          : rawText;
        const blobUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
        setSubtitleUrl(blobUrl);
        setSubtitlesOn(true);
      } catch {
        // ignore missing sidecar subtitles
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [api, isVideo, item.name, item.parentId]);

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

  // Sync HTML5 TextTrack mode with subtitle toggle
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
    if (playing) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2400);
    }
  }, [playing]);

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

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      const el = mediaRef.current;
      if (!el || !Number.isFinite(el.duration)) return;
      const next = Math.max(0, Math.min(el.duration, el.currentTime + deltaSeconds));
      el.currentTime = next;
      setCurrentTime(next);
    },
    []
  );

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

  const handleLoadedMetadata = () => {
    const el = mediaRef.current;
    if (!el) return;
    setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    setBuffering(false);
    setStreamError(null);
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
          preload="metadata"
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
        background: "#0b0f14",
        color: "#ffffff",
      }}
    >
      {/* Unified Custom Theater Container (Fullscreen includes controls & subtitles) */}
      <div
        ref={stageRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => {
          if (playing) setControlsVisible(false);
        }}
        style={{
          position: "relative",
          width: "100%",
          maxWidth: isFullscreen ? "100%" : 1020,
          height: isFullscreen ? "100%" : "min(76vh, 640px)",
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
        <video
          ref={mediaRef as React.RefObject<HTMLVideoElement>}
          src={streamSrc}
          preload="metadata"
          playsInline
          onClick={togglePlay}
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

        {/* Center Error State */}
        {streamError && (
          <div
            role="alert"
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(11, 15, 20, 0.88)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              padding: 24,
              textAlign: "center",
              zIndex: 5,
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

        {/* Center Play / Buffering Indicator */}
        {!streamError && (buffering || !playing) && (
          <button
            type="button"
            aria-label={playing ? "Buffering" : "Play video"}
            onClick={togglePlay}
            style={{
              position: "absolute",
              width: 62,
              height: 62,
              borderRadius: "50%",
              border: "1px solid rgba(255,255,255,0.22)",
              background: "rgba(0, 90, 126, 0.88)",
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
              <Loader2 size={26} style={{ animation: "spin 1s linear infinite" }} />
            ) : (
              <Play size={26} style={{ marginLeft: 3 }} />
            )}
          </button>
        )}

        {/* Resume Notification Pill */}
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
              background: "rgba(15, 23, 42, 0.85)",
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

        {/* Integrated Drive / v3 Style Player Bottom Control Bar */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            padding: "28px 14px 12px",
            background:
              "linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.52) 60%, transparent 100%)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            opacity: controlsVisible || !playing ? 1 : 0,
            pointerEvents: controlsVisible || !playing ? "auto" : "none",
            transition: "opacity 160ms ease",
            zIndex: 4,
          }}
        >
          {/* Seekable Scrubber Bar */}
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
              height: 6,
              borderRadius: 3,
              background: "rgba(255,255,255,0.2)",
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
                background: "rgba(255,255,255,0.34)",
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
                boxShadow: "0 1px 4px rgba(0,0,0,0.6)",
              }}
            />
          </div>

          {/* Action Buttons Row */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                className="icon-btn"
                style={{ color: "#ffffff", width: 32, height: 32 }}
                aria-label={playing ? "Pause video" : "Play video"}
                onClick={togglePlay}
              >
                {playing ? <Pause size={17} /> : <Play size={17} />}
              </button>

              <button
                type="button"
                className="icon-btn"
                style={{ color: "#e2e8f0", width: 30, height: 30 }}
                aria-label="Rewind 10 seconds"
                onClick={() => seekBy(-10)}
              >
                <RotateCcw size={15} />
              </button>

              <button
                type="button"
                className="icon-btn"
                style={{ color: "#e2e8f0", width: 30, height: 30 }}
                aria-label="Forward 10 seconds"
                onClick={() => seekBy(10)}
              >
                <RotateCw size={15} />
              </button>

              <button
                type="button"
                className="icon-btn"
                style={{ color: "#e2e8f0", width: 30, height: 30 }}
                aria-label={muted ? "Unmute" : "Mute"}
                onClick={() => {
                  const el = mediaRef.current;
                  if (!el) return;
                  el.muted = !el.muted;
                  setMuted(el.muted);
                }}
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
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
                style={{ width: 68, accentColor: "#005A7E", cursor: "pointer" }}
              />

              <span className="tabular-nums" style={{ fontSize: 12, color: "#e2e8f0", marginLeft: 4 }}>
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>

              <span
                className="tabular-nums hide-sm"
                style={{ fontSize: 11, color: "#94a3b8", marginLeft: 4 }}
              >
                Buffered {bufferedPct}%
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {subtitleUrl ? (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={subtitlesOn ? "Disable subtitles" : "Enable subtitles"}
                  aria-pressed={subtitlesOn}
                  onClick={() => setSubtitlesOn((s) => !s)}
                  style={{
                    color: subtitlesOn ? "#38bdf8" : "#94a3b8",
                    width: 30,
                    height: 30,
                  }}
                >
                  <Captions size={16} />
                </button>
              ) : null}

              <button
                type="button"
                className="icon-btn"
                aria-label="Load subtitle file"
                title="Load .vtt/.srt subtitles"
                onClick={() => subInputRef.current?.click()}
                style={{ color: "#e2e8f0", width: 30, height: 30 }}
              >
                <Upload size={15} />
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

              <select
                aria-label="Playback speed"
                value={playbackRate}
                onChange={(e) => {
                  const rate = Number(e.target.value);
                  setPlaybackRate(rate);
                  if (mediaRef.current) mediaRef.current.playbackRate = rate;
                }}
                className="tabular-nums"
                style={{
                  background: "rgba(15, 23, 42, 0.85)",
                  border: "1px solid rgba(255,255,255,0.2)",
                  borderRadius: 6,
                  padding: "3px 6px",
                  color: "#ffffff",
                  fontSize: 12,
                  height: 28,
                }}
              >
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                  <option key={r} value={r}>
                    {r}x
                  </option>
                ))}
              </select>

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
                style={{ color: "#e2e8f0", width: 30, height: 30 }}
              >
                <PictureInPicture2 size={15} />
              </button>

              <button
                type="button"
                className="icon-btn"
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                onClick={toggleFullscreen}
                style={{ color: "#e2e8f0", width: 30, height: 30 }}
              >
                {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
