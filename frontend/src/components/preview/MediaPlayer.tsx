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
import type {
  DriveItem,
  VideoRenditionItem,
  VideoTranscodeJobView,
} from "../../types/api";
import { formatBytes } from "../../utils/format";

interface MediaPlayerProps {
  item: DriveItem;
  url: string;
  downloadUrl?: string | null;
  isVideo: boolean;
}

interface QualityOption {
  id: string;
  qualityKey: string; // "360p" | "480p" | "720p" | "original"
  label: string;
  shortLabel: string;
  sublabel?: string;
  driveId: string;
  sizeBytes: number;
  bitrateKbps?: number;
}

interface BufferedSegment {
  startPct: number;
  widthPct: number;
}

const QUALITY_PREF_KEY = "airshare_video_quality";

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

function shortResolutionLabel(height: number): string {
  if (!Number.isFinite(height) || height <= 0) return "Original";
  if (height >= 2100) return "4K";
  if (height >= 1400) return "1440p";
  if (height >= 1000) return "1080p";
  if (height >= 700) return "720p";
  if (height >= 460) return "480p";
  return `${height}p`;
}

function formatRenditionSublabel(
  sizeBytes: number,
  originalBytes: number,
  bitrateKbps?: number
): string {
  const parts: string[] = [];
  if (sizeBytes > 0) parts.push(formatBytes(sizeBytes));
  if (bitrateKbps && bitrateKbps > 0) {
    parts.push(
      bitrateKbps >= 1000
        ? `${(bitrateKbps / 1000).toFixed(1)} Mbps`
        : `${bitrateKbps} kbps`
    );
  }
  if (sizeBytes > 0 && originalBytes > sizeBytes) {
    const savedPct = Math.round((1 - sizeBytes / originalBytes) * 100);
    if (savedPct >= 10) parts.push(`-${savedPct}%`);
  }
  return parts.join(" · ");
}

function isTimeInsideBuffered(el: HTMLMediaElement, targetSec: number): boolean {
  try {
    for (let i = 0; i < el.buffered.length; i++) {
      if (targetSec >= el.buffered.start(i) && targetSec <= el.buffered.end(i)) {
        return true;
      }
    }
  } catch {
    // ignore TimeRanges access issues
  }
  return false;
}

function readBufferedSegments(el: HTMLMediaElement): BufferedSegment[] {
  const dur = el.duration;
  if (!Number.isFinite(dur) || dur <= 0 || el.buffered.length === 0) return [];
  const segs: BufferedSegment[] = [];
  for (let i = 0; i < el.buffered.length; i++) {
    const start = Math.max(0, el.buffered.start(i));
    const end = Math.min(dur, el.buffered.end(i));
    if (end > start) {
      segs.push({
        startPct: (start / dur) * 100,
        widthPct: ((end - start) / dur) * 100,
      });
    }
  }
  return segs;
}

function pickInitialQuality(
  options: QualityOption[],
  originalSizeBytes: number
): QualityOption {
  const originalOpt = options.find((o) => o.id === "original") || options[0]!;
  const lowerOpts = options.filter((o) => o.id !== "original");
  if (lowerOpts.length === 0) return originalOpt;

  let savedPref = "auto";
  try {
    savedPref = window.localStorage.getItem(QUALITY_PREF_KEY) || "auto";
  } catch {
    savedPref = "auto";
  }

  if (savedPref === "original") return originalOpt;

  if (savedPref === "360p" || savedPref === "480p" || savedPref === "720p") {
    const exact = lowerOpts.find((o) => o.qualityKey === savedPref);
    if (exact) return exact;
    const prefNum = parseInt(savedPref, 10);
    const closestBelow = lowerOpts.find((o) => parseInt(o.qualityKey, 10) <= prefNum);
    return closestBelow || lowerOpts[lowerOpts.length - 1]!;
  }

  // Auto mode: for heavy source files (>= 40 MB), pick a smooth faststart rendition matching network speed
  if (originalSizeBytes >= 40 * 1024 * 1024) {
    const conn = (navigator as Navigator & { connection?: { downlink?: number; saveData?: boolean } }).connection;
    if (conn?.saveData) {
      return lowerOpts.find((o) => o.qualityKey === "360p") || lowerOpts[lowerOpts.length - 1]!;
    }
    const downlink = conn?.downlink;
    if (typeof downlink === "number" && downlink > 0) {
      if (downlink <= 2.2) {
        return lowerOpts.find((o) => o.qualityKey === "360p") || lowerOpts[lowerOpts.length - 1]!;
      }
      if (downlink <= 5.5) {
        return (
          lowerOpts.find((o) => o.qualityKey === "480p") ||
          lowerOpts.find((o) => o.qualityKey === "360p") ||
          lowerOpts[0]!
        );
      }
    }
    return (
      lowerOpts.find((o) => o.qualityKey === "720p") ||
      lowerOpts.find((o) => o.qualityKey === "480p") ||
      lowerOpts[0]!
    );
  }

  return originalOpt;
}

export function MediaPlayer({ item, url, downloadUrl, isVideo }: MediaPlayerProps) {
  const { api } = useAuth();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<{ time: number; autoPlay: boolean; rate: number } | null>(null);
  const scrubbingRef = useRef(false);
  const lastScrubTimeRef = useRef<number | null>(null);
  const lastSavedResumeRef = useRef(-1);

  const hasRenditionsApi = isVideo && typeof api.getVideoRenditions === "function";

  // Delay setting initial <video src> until the ~30ms /renditions lookup finishes so
  // users preferring 360p/480p/720p never waste data downloading bytes from a 458 MB original.
  const [streamSrc, setStreamSrc] = useState<string>(hasRenditionsApi ? "" : url);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [bufferedSegments, setBufferedSegments] = useState<BufferedSegment[]>([]);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [videoHeight, setVideoHeight] = useState(0);
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);
  const [subtitlesOn, setSubtitlesOn] = useState(true);
  const [resumedFrom, setResumedFrom] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [trackHovered, setTrackHovered] = useState(false);
  const [hoverTime, setHoverTime] = useState<{ pct: number; time: number } | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([
    {
      id: "original",
      qualityKey: "original",
      label: "Original",
      shortLabel: "Original",
      sublabel: formatBytes(item.sizeBytes),
      driveId: item.driveId,
      sizeBytes: item.sizeBytes,
    },
  ]);
  const [selectedQualityId, setSelectedQualityId] = useState("original");
  const [transcodeJob, setTranscodeJob] = useState<VideoTranscodeJobView | null>(null);
  const [autoTranscodeConfigured, setAutoTranscodeConfigured] = useState(false);
  const [triggeringTranscode, setTriggeringTranscode] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPane, setSettingsPane] = useState<"main" | "quality" | "speed">("main");

  const resumeKey = `airshare_playback:${item.driveId}`;

  const buildQualityList = useCallback(
    (
      renditions: VideoRenditionItem[],
      sidecars: Array<{ heightNum: number; option: QualityOption }>
    ): QualityOption[] => {
      const list: QualityOption[] = [];
      const seenKeys = new Set<string>();

      const sortedRenditions = [...renditions].sort(
        (a, b) => parseInt(b.quality, 10) - parseInt(a.quality, 10)
      );
      for (const r of sortedRenditions) {
        seenKeys.add(r.quality);
        list.push({
          id: `rend:${r.quality}`,
          qualityKey: r.quality,
          label: r.quality,
          shortLabel: r.quality,
          sublabel: formatRenditionSublabel(r.sizeBytes, item.sizeBytes, r.bitrateKbps),
          driveId: r.driveId,
          sizeBytes: r.sizeBytes,
          bitrateKbps: r.bitrateKbps,
        });
      }

      const sortedSidecars = [...sidecars].sort((a, b) => b.heightNum - a.heightNum);
      for (const sc of sortedSidecars) {
        if (seenKeys.has(sc.option.qualityKey)) continue;
        seenKeys.add(sc.option.qualityKey);
        list.push(sc.option);
      }

      list.push({
        id: "original",
        qualityKey: "original",
        label: "Original",
        shortLabel: "Original",
        sublabel: formatBytes(item.sizeBytes),
        driveId: item.driveId,
        sizeBytes: item.sizeBytes,
      });

      // Keep highest-to-lowest resolution order with Original at top
      const original = list.pop()!;
      return [original, ...list];
    },
    [item.driveId, item.sizeBytes]
  );

  // Reset player state when source file changes
  useEffect(() => {
    setStreamSrc(hasRenditionsApi ? "" : url);
    setStreamError(null);
    setBuffering(true);
    setPlaying(false);
    setCurrentTime(0);
    setScrubTime(null);
    setDuration(0);
    setBufferedSegments([]);
    setVideoHeight(0);
    setSelectedQualityId("original");
    setTranscodeJob(null);
    setSettingsOpen(false);
    setSettingsPane("main");
    scrubbingRef.current = false;
  }, [hasRenditionsApi, item.driveId, url]);

  // Discover transcoded renditions + sidecar subtitles/variants and pick initial stream without wasting original bytes
  useEffect(() => {
    if (!isVideo) return;
    let cancelled = false;
    const baseName = item.name.replace(/\.[^.]+$/, "").toLowerCase();

    (async () => {
      let renditions: VideoRenditionItem[] = [];
      let job: VideoTranscodeJobView | null = null;
      let autoCfg = false;

      if (typeof api.getVideoRenditions === "function") {
        try {
          const rendRes = await api.getVideoRenditions(item.driveId);
          if (!cancelled) {
            renditions = rendRes.renditions || [];
            job = rendRes.job || null;
            autoCfg = Boolean(rendRes.autoTranscodeConfigured);
            setTranscodeJob(job);
            setAutoTranscodeConfigured(autoCfg);
          }
        } catch {
          // Fall back gracefully to direct original stream
        }
      }

      if (cancelled) return;

      const initialOptions = buildQualityList(renditions, []);
      setQualityOptions(initialOptions);

      const chosen = pickInitialQuality(initialOptions, item.sizeBytes);
      setSelectedQualityId(chosen.id);

      if (chosen.id === "original") {
        setStreamSrc(url);
      } else {
        try {
          const ticket = await api.createStreamTicket(chosen.driveId);
          if (!cancelled) {
            setStreamSrc(api.buildStreamUrl(chosen.driveId, ticket));
          }
        } catch {
          if (!cancelled) {
            setSelectedQualityId("original");
            setStreamSrc(url);
          }
        }
      }

      // Discover sidecar .vtt/.srt subtitles and manual companion quality files in the background
      try {
        const res = await api.listFolderChildren(item.parentId, { limit: 150 });
        if (cancelled) return;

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

        const escaped = baseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const variantRegex = new RegExp(
          `^${escaped}[._\\s-]*(2160p|1440p|1080p|720p|480p|360p|240p)\\.[^.]+$`,
          "i"
        );
        const sidecars: Array<{ heightNum: number; option: QualityOption }> = [];

        for (const f of res.items) {
          if (f.isFolder || f.driveId === item.driveId) continue;
          const m = f.name.match(variantRegex);
          if (m?.[1]) {
            const qLabel = m[1].toLowerCase();
            sidecars.push({
              heightNum: parseInt(qLabel, 10),
              option: {
                id: `var:${f.driveId}`,
                qualityKey: qLabel,
                label: qLabel,
                shortLabel: qLabel,
                sublabel: formatRenditionSublabel(f.sizeBytes, item.sizeBytes),
                driveId: f.driveId,
                sizeBytes: f.sizeBytes,
              },
            });
          }
        }

        if (sidecars.length > 0 && !cancelled) {
          setQualityOptions(buildQualityList(renditions, sidecars));
        }
      } catch {
        // ignore missing sidecar files
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [api, buildQualityList, isVideo, item.driveId, item.name, item.parentId, item.sizeBytes, url]);

  // Poll transcode status automatically while encoding is in progress
  useEffect(() => {
    if (
      !isVideo ||
      typeof api.getVideoRenditions !== "function" ||
      (transcodeJob?.status !== "queued" && transcodeJob?.status !== "processing")
    ) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getVideoRenditions(item.driveId);
        if (cancelled) return;
        setTranscodeJob(res.job);
        if (res.renditions && res.renditions.length > 0) {
          setQualityOptions((prev) => {
            const existingSidecars = prev
              .filter((o) => o.id.startsWith("var:"))
              .map((option) => ({
                heightNum: parseInt(option.qualityKey, 10) || 0,
                option,
              }));
            return buildQualityList(res.renditions, existingSidecars);
          });
        }
      } catch {
        // retry on next tick
      }
    }, 8000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [api, buildQualityList, isVideo, item.driveId, transcodeJob?.status]);

  // 60fps smooth playhead sync while playing
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    const tick = () => {
      const el = mediaRef.current;
      if (el && !scrubbingRef.current) {
        setCurrentTime(el.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing]);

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
    if (playing && !settingsOpen && !scrubbingRef.current) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2400);
    }
  }, [playing, settingsOpen]);

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el || !streamSrc) return;
    if (el.paused) {
      void el.play().catch((err) => {
        setStreamError(err instanceof Error ? err.message : "Unable to start playback");
      });
    } else {
      el.pause();
    }
  }, [streamSrc]);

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

  const activeQualityOption =
    qualityOptions.find((q) => q.id === selectedQualityId) || qualityOptions[0]!;

  const reloadStream = useCallback(async () => {
    setStreamError(null);
    setBuffering(true);
    try {
      const targetDriveId = activeQualityOption?.driveId || item.driveId;
      const ticket = await api.createStreamTicket(targetDriveId);
      setStreamSrc(api.buildStreamUrl(targetDriveId, ticket));
      mediaRef.current?.load();
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : "Failed to refresh stream ticket");
      setBuffering(false);
    }
  }, [activeQualityOption?.driveId, api, item.driveId]);

  const selectQuality = async (opt: QualityOption) => {
    if (opt.id === selectedQualityId && streamSrc) {
      setSettingsOpen(false);
      setSettingsPane("main");
      return;
    }

    setSelectedQualityId(opt.id);
    setSettingsOpen(false);
    setSettingsPane("main");

    try {
      window.localStorage.setItem(QUALITY_PREF_KEY, opt.qualityKey);
    } catch {
      // ignore storage errors
    }

    const el = mediaRef.current;
    const wasPlaying = Boolean(el && !el.paused);
    const savedTime = el?.currentTime ?? currentTime;
    const savedRate = el?.playbackRate ?? playbackRate;

    setBuffering(true);
    setStreamError(null);
    setBufferedSegments([]);
    pendingSeekRef.current = { time: savedTime, autoPlay: wasPlaying, rate: savedRate };

    try {
      if (opt.id === "original") {
        const ticket = await api.createStreamTicket(item.driveId);
        setStreamSrc(api.buildStreamUrl(item.driveId, ticket));
      } else {
        const ticket = await api.createStreamTicket(opt.driveId);
        setStreamSrc(api.buildStreamUrl(opt.driveId, ticket));
      }
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : "Failed to switch quality stream");
      setBuffering(false);
    }
  };

  const handleRequestTranscode = async () => {
    if (typeof api.triggerVideoTranscode !== "function" || triggeringTranscode) return;
    setTriggeringTranscode(true);
    try {
      const res = await api.triggerVideoTranscode(item.driveId);
      if (res.job) {
        setTranscodeJob(res.job);
      } else {
        setTranscodeJob({
          sourceDriveId: item.driveId,
          sourceModifiedTime: item.modifiedTime,
          status: "queued",
          sourceWidth: 0,
          sourceHeight: 0,
          durationSec: duration,
          errorMessage: null,
          requestedBy: "",
          updatedAt: Date.now(),
        });
      }
    } catch (err) {
      setStreamError(
        err instanceof Error ? err.message : "Failed to start video quality encoding"
      );
    } finally {
      setTriggeringTranscode(false);
    }
  };

  const handleLoadedMetadata = () => {
    const el = mediaRef.current;
    if (!el) return;
    setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    setBuffering(false);
    setStreamError(null);
    setBufferedSegments(readBufferedSegments(el));

    if (isVideo && "videoHeight" in el && el.videoHeight > 0 && selectedQualityId === "original") {
      setVideoHeight(el.videoHeight);
    }

    if (pendingSeekRef.current) {
      const pending = pendingSeekRef.current;
      pendingSeekRef.current = null;
      el.playbackRate = pending.rate;
      if (pending.time > 0 && Number.isFinite(el.duration) && pending.time < el.duration) {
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
    if (!el) return;
    setBufferedSegments(readBufferedSegments(el));
  };

  const handleTimeUpdate = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (!scrubbingRef.current) {
      setCurrentTime(el.currentTime);
    }
    updateBufferProgress();
    const wholeSec = Math.floor(el.currentTime);
    if (Math.abs(wholeSec - lastSavedResumeRef.current) >= 2) {
      lastSavedResumeRef.current = wholeSec;
      try {
        window.localStorage.setItem(resumeKey, String(wholeSec));
      } catch {
        // ignore storage errors
      }
    }
  };

  const handleMediaError = () => {
    const el = mediaRef.current;
    if (!streamSrc) return;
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

  // Snappy 60fps pointer-capture scrubbing:
  // - Instant visual thumb movement on drag
  // - Live frame preview if target is already in buffer (0 network requests)
  // - Clean single seek commit on release when jumping to unbuffered regions
  const computeScrubFromEvent = (clientX: number, targetEl: HTMLDivElement) => {
    const rect = targetEl.getBoundingClientRect();
    const safeX = Number.isFinite(clientX) ? clientX : rect.left;
    const ratio =
      rect.width > 0 ? Math.max(0, Math.min(1, (safeX - rect.left) / rect.width)) : 0;
    return { ratio, time: ratio * duration };
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = mediaRef.current;
    if (!el || !Number.isFinite(duration) || duration <= 0) return;

    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom or older browsers may not implement setPointerCapture
    }

    scrubbingRef.current = true;
    const { ratio, time } = computeScrubFromEvent(e.clientX, e.currentTarget);
    lastScrubTimeRef.current = time;
    setScrubTime(time);
    setHoverTime({ pct: ratio * 100, time });
    if (Number.isFinite(time) && isTimeInsideBuffered(el, time)) {
      el.currentTime = time;
    }
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    if (!Number.isFinite(e.clientX)) return;
    const { ratio, time } = computeScrubFromEvent(e.clientX, e.currentTarget);
    setHoverTime({ pct: ratio * 100, time });

    if (!scrubbingRef.current) return;
    lastScrubTimeRef.current = time;
    setScrubTime(time);
    const el = mediaRef.current;
    if (el && Number.isFinite(time) && isTimeInsideBuffered(el, time)) {
      el.currentTime = time;
    }
  };

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const el = mediaRef.current;
    if (el && Number.isFinite(duration) && duration > 0) {
      const target = Number.isFinite(e.clientX)
        ? computeScrubFromEvent(e.clientX, e.currentTarget).time
        : lastScrubTimeRef.current;
      if (target !== null && Number.isFinite(target)) {
        el.currentTime = target;
        setCurrentTime(target);
      }
    }
    lastScrubTimeRef.current = null;
    setScrubTime(null);
    scheduleHideControls();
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

  const displayTime = scrubTime !== null ? scrubTime : currentTime;
  const playedPct = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;

  const activeQualityLabel =
    selectedQualityId === "original"
      ? resolutionLabel(videoHeight || transcodeJob?.sourceHeight || 0)
      : activeQualityOption?.label || "Original";

  const activeQualityBadge =
    selectedQualityId === "original"
      ? shortResolutionLabel(videoHeight || transcodeJob?.sourceHeight || 0)
      : activeQualityOption?.shortLabel || "Original";

  const hasLowerQualities = qualityOptions.some((o) => o.id !== "original");
  const isEncodingActive =
    transcodeJob?.status === "queued" || transcodeJob?.status === "processing";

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
          src={streamSrc || undefined}
          preload="auto"
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onProgress={updateBufferProgress}
          onPlay={() => setPlaying(true)}
          onPlaying={() => {
            setPlaying(true);
            setBuffering(false);
          }}
          onPause={() => setPlaying(false)}
          onWaiting={() => setBuffering(true)}
          onSeeking={() => setBuffering(true)}
          onSeeked={() => setBuffering(false)}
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
                aria-valuenow={Math.floor(displayTime)}
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={finishScrub}
                onPointerCancel={finishScrub}
                style={{
                  position: "relative",
                  padding: "7px 0",
                  cursor: "pointer",
                  touchAction: "none",
                }}
              >
                <div
                  style={{
                    position: "relative",
                    height: 6,
                    borderRadius: 3,
                    background: "rgba(255,255,255,0.15)",
                  }}
                >
                  {bufferedSegments.map((seg, idx) => (
                    <div
                      key={idx}
                      style={{
                        position: "absolute",
                        left: `${seg.startPct}%`,
                        top: 0,
                        height: "100%",
                        width: `${seg.widthPct}%`,
                        background: "rgba(255,255,255,0.28)",
                        borderRadius: 3,
                      }}
                    />
                  ))}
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
                    {formatDuration(displayTime)} / {formatDuration(duration)}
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
          if (playing && !settingsOpen && !scrubbingRef.current) setControlsVisible(false);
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
        <video
          ref={mediaRef as React.RefObject<HTMLVideoElement>}
          src={streamSrc || undefined}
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
          onPlaying={() => {
            setPlaying(true);
            setBuffering(false);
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
          onSeeking={() => setBuffering(true)}
          onSeeked={() => setBuffering(false)}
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
              width: 276,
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
                    <span className="tabular-nums">{activeQualityLabel}</span>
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
                  const label =
                    opt.id === "original"
                      ? resolutionLabel(videoHeight || transcodeJob?.sourceHeight || 0)
                      : opt.label;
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
                        gap: 8,
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: isActive ? "rgba(0, 90, 126, 0.34)" : "transparent",
                        color: "#f8fafc",
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Check size={14} style={{ opacity: isActive ? 1 : 0, flexShrink: 0 }} />
                        <span>{label}</span>
                      </span>
                      {opt.sublabel && (
                        <span
                          className="tabular-nums"
                          style={{ fontSize: 11, color: "#94a3b8", whiteSpace: "nowrap" }}
                        >
                          {opt.sublabel}
                        </span>
                      )}
                    </button>
                  );
                })}

                {isEncodingActive && (
                  <div
                    style={{
                      padding: "8px 10px",
                      marginTop: 4,
                      borderTop: "1px solid rgba(255,255,255,0.08)",
                      fontSize: 11,
                      color: "#cbd5e1",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Loader2 size={13} style={{ animation: "spin 1s linear infinite", flexShrink: 0 }} />
                    <span>Encoding 360p / 480p / 720p renditions…</span>
                  </div>
                )}

                {!hasLowerQualities && !isEncodingActive && autoTranscodeConfigured && (
                  <div
                    style={{
                      padding: "8px 6px 4px",
                      marginTop: 4,
                      borderTop: "1px solid rgba(255,255,255,0.08)",
                    }}
                  >
                    <button
                      type="button"
                      disabled={triggeringTranscode}
                      onClick={() => void handleRequestTranscode()}
                      className="btn btn-secondary"
                      style={{
                        width: "100%",
                        height: 30,
                        fontSize: 12,
                        justifyContent: "center",
                        background: "rgba(255,255,255,0.08)",
                        color: "#f8fafc",
                        borderColor: "rgba(255,255,255,0.16)",
                      }}
                    >
                      {triggeringTranscode ? "Queuing encoder…" : "Generate 360p / 480p / 720p"}
                    </button>
                  </div>
                )}

                {transcodeJob?.status === "failed" && transcodeJob.errorMessage && (
                  <div style={{ padding: "6px 10px", fontSize: 11, color: "#fca5a5", lineHeight: 1.4 }}>
                    Last encode failed: {transcodeJob.errorMessage}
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
                        background: isActive ? "rgba(0, 90, 126, 0.34)" : "transparent",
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

        {/* Google-Drive-style Floating Pill Controls + Snappy 60fps Scrubber */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            padding: "24px 14px 12px",
            background:
              "linear-gradient(to top, rgba(0,0,0,0.86) 0%, rgba(0,0,0,0.45) 60%, transparent 100%)",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            opacity: controlsVisible || !playing || settingsOpen || scrubTime !== null ? 1 : 0,
            pointerEvents:
              controlsVisible || !playing || settingsOpen || scrubTime !== null ? "auto" : "none",
            transition: "opacity 160ms ease",
            zIndex: 4,
          }}
        >
          {/* Scrubber Bar with Generous 18px Pointer Hit-Area */}
          <div
            role="slider"
            aria-label="Video progress"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(displayTime)}
            onPointerDown={handleScrubPointerDown}
            onPointerMove={handleScrubPointerMove}
            onPointerUp={finishScrub}
            onPointerCancel={finishScrub}
            onPointerEnter={() => setTrackHovered(true)}
            onPointerLeave={() => {
              setTrackHovered(false);
              if (!scrubbingRef.current) setHoverTime(null);
            }}
            style={{
              position: "relative",
              padding: "7px 0",
              cursor: "pointer",
              touchAction: "none",
              userSelect: "none",
            }}
          >
            {hoverTime && (
              <div
                className="tabular-nums"
                style={{
                  position: "absolute",
                  bottom: 22,
                  left: `${Math.max(4, Math.min(96, hoverTime.pct))}%`,
                  transform: "translateX(-50%)",
                  padding: "2px 7px",
                  borderRadius: 4,
                  background: "#0f172a",
                  border: "1px solid rgba(255,255,255,0.14)",
                  color: "#ffffff",
                  fontSize: 11,
                  pointerEvents: "none",
                  whiteSpace: "nowrap",
                }}
              >
                {formatDuration(hoverTime.time)}
              </div>
            )}

            <div
              style={{
                position: "relative",
                height: trackHovered || scrubTime !== null ? 6 : 4,
                borderRadius: 3,
                background: "rgba(255,255,255,0.22)",
                transition: "height 100ms ease",
              }}
            >
              {bufferedSegments.map((seg, idx) => (
                <div
                  key={idx}
                  style={{
                    position: "absolute",
                    left: `${seg.startPct}%`,
                    top: 0,
                    height: "100%",
                    width: `${seg.widthPct}%`,
                    background: "rgba(255,255,255,0.38)",
                    borderRadius: 3,
                  }}
                />
              ))}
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
                  transform: `translate(-50%, -50%) scale(${trackHovered || scrubTime !== null ? 1.15 : 1})`,
                  width: 13,
                  height: 13,
                  borderRadius: "50%",
                  background: "#ffffff",
                  boxShadow: "0 1px 4px rgba(0,0,0,0.65)",
                  transition: scrubTime !== null ? "none" : "transform 100ms ease",
                }}
              />
            </div>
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
                  {formatDuration(displayTime)} / {formatDuration(duration)}
                </span>
              </div>
            </div>

            {/* Right Pill Group: Volume, CC, Active Quality Quick-Toggle, Gear, PiP, Fullscreen */}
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

              {/* 1-Click Quality Selector Pill */}
              <button
                type="button"
                aria-label={`Current quality: ${activeQualityBadge}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (settingsOpen && settingsPane === "quality") {
                    setSettingsOpen(false);
                  } else {
                    setSettingsOpen(true);
                    setSettingsPane("quality");
                  }
                }}
                className="tabular-nums"
                style={{
                  height: 24,
                  padding: "0 8px",
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.16)",
                  background:
                    selectedQualityId !== "original"
                      ? "rgba(0, 90, 126, 0.55)"
                      : "rgba(255,255,255,0.08)",
                  color: "#f8fafc",
                  fontSize: 11,
                  fontWeight: 500,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {activeQualityBadge}
              </button>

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
      </div>
    </div>
  );
}
