import {
  Captions,
  Maximize,
  PictureInPicture2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import type { DriveItem } from "../../types/api";

interface MediaPlayerProps {
  item: DriveItem;
  url: string;
  isVideo: boolean;
}

function srtToVtt(srtText: string): string {
  const converted = srtText
    .replace(/\r+/g, "")
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${converted}`;
}

export function MediaPlayer({ item, url, isVideo }: MediaPlayerProps) {
  const { api } = useAuth();
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const subInputRef = useRef<HTMLInputElement>(null);

  const [playbackRate, setPlaybackRate] = useState(1);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);
  const [resumedFrom, setResumedFrom] = useState<number | null>(null);

  const resumeKey = `airshare_playback:${item.driveId}`;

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
          return (
            lower === `${baseName}.vtt` ||
            lower === `${baseName}.srt`
          );
        });
        if (!subFile || cancelled) return;
        const ticket = await api.createStreamTicket(subFile.driveId);
        const subRes = await fetch(api.buildStreamUrl(subFile.driveId, ticket));
        const rawText = await subRes.text();
        if (cancelled) return;
        const vtt = subFile.name.toLowerCase().endsWith(".srt")
          ? srtToVtt(rawText)
          : rawText;
        const blobUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
        setSubtitleUrl(blobUrl);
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

  const handleLoadedMetadata = () => {
    const el = mediaRef.current;
    if (!el) return;
    try {
      const saved = Number(window.localStorage.getItem(resumeKey) || "0");
      if (saved > 5 && saved < el.duration - 3) {
        el.currentTime = saved;
        setResumedFrom(saved);
      }
    } catch {
      // ignore
    }
  };

  const handleTimeUpdate = () => {
    const el = mediaRef.current;
    if (!el) return;
    try {
      window.localStorage.setItem(resumeKey, String(Math.floor(el.currentTime)));
    } catch {
      // ignore
    }
    if (el.buffered.length > 0 && el.duration > 0) {
      const end = el.buffered.end(el.buffered.length - 1);
      setBufferedPct(Math.round((end / el.duration) * 100));
    }
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        gap: 12,
        background: "#0b0f14",
        color: "#ffffff",
      }}
    >
      {isVideo ? (
        <video
          ref={mediaRef as React.RefObject<HTMLVideoElement>}
          src={url}
          controls
          playsInline
          crossOrigin="use-credentials"
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onProgress={handleTimeUpdate}
          style={{
            width: "100%",
            maxWidth: 960,
            maxHeight: "68vh",
            borderRadius: "var(--as-radius-md)",
            background: "#000000",
          }}
        >
          {subtitleUrl && (
            <track label="Subtitles" kind="subtitles" src={subtitleUrl} default />
          )}
        </video>
      ) : (
        <div
          style={{
            width: "100%",
            maxWidth: 540,
            padding: 28,
            borderRadius: "var(--as-radius-lg)",
            background: "#151b23",
            border: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          <div style={{ marginBottom: 14, fontWeight: 500, fontSize: 15 }}>{item.name}</div>
          <audio
            ref={mediaRef as React.RefObject<HTMLAudioElement>}
            src={url}
            controls
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            style={{ width: "100%" }}
          />
        </div>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          fontSize: 12,
          color: "#cbd5e1",
        }}
      >
        <span className="tabular-nums">Buffered {bufferedPct}%</span>
        {resumedFrom !== null && (
          <span className="tabular-nums">
            Resumed from {Math.floor(resumedFrom / 60)}:
            {String(Math.floor(resumedFrom % 60)).padStart(2, "0")}
          </span>
        )}

        <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span>Speed</span>
          <select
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
            }}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
        </label>

        {isVideo && (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 30, fontSize: 12, background: "#1b2430", color: "#fff", borderColor: "rgba(255,255,255,0.2)" }}
              onClick={() => subInputRef.current?.click()}
            >
              <Captions size={14} />
              <span>{subtitleUrl ? "Replace subtitles" : "Load .vtt/.srt"}</span>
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
                const vtt = file.name.toLowerCase().endsWith(".srt") ? srtToVtt(text) : text;
                setSubtitleUrl(URL.createObjectURL(new Blob([vtt], { type: "text/vtt" })));
              }}
            />

            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 30, fontSize: 12, background: "#1b2430", color: "#fff", borderColor: "rgba(255,255,255,0.2)" }}
              onClick={() => {
                const v = mediaRef.current as HTMLVideoElement | null;
                if (v && "requestPictureInPicture" in v) {
                  void v.requestPictureInPicture().catch(() => undefined);
                }
              }}
            >
              <PictureInPicture2 size={14} />
              <span>PiP</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 30, fontSize: 12, background: "#1b2430", color: "#fff", borderColor: "rgba(255,255,255,0.2)" }}
              onClick={() => {
                void mediaRef.current?.requestFullscreen?.().catch(() => undefined);
              }}
            >
              <Maximize size={14} />
              <span>Fullscreen</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
