#!/usr/bin/env node
/**
 * AirShare Video Transcoder (runs on GitHub Actions ubuntu-latest)
 *
 * Downloads a source video via the authenticated AirShare Worker internal endpoint,
 * encodes faststart multi-bitrate MP4 renditions (360p / 480p / 720p) with 2-second
 * keyframes for snappy seeking and genuine bandwidth reduction, uploads them into
 * `.airshare_renditions` via single-use Drive resumable session URIs, and reports
 * metadata back to D1.
 *
 * Zero Google OAuth credentials are stored in GitHub Secrets.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { openSync, readSync, closeSync, statSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const API_BASE = (process.env.AIRSHARE_API_URL || "").trim().replace(/\/$/, "");
const SECRET = (process.env.AIRSHARE_TRANSCODE_SECRET || "").trim();
const SOURCE_DRIVE_ID = (process.env.SOURCE_DRIVE_ID || "").trim();

if (!API_BASE || !SECRET || !SOURCE_DRIVE_ID) {
  console.error("Missing required env vars: AIRSHARE_API_URL, AIRSHARE_TRANSCODE_SECRET, SOURCE_DRIVE_ID");
  process.exit(1);
}

const WORK_DIR = join(tmpdir(), `airshare-transcode-${Date.now()}`);
const INPUT_PATH = join(WORK_DIR, "input.bin");
const CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB (multiple of 256 KiB required by Google Drive)

const PROFILES = [
  {
    quality: "360p",
    targetShortEdge: 360,
    crf: "27",
    maxrate: "650k",
    bufsize: "1300k",
    audioBitrate: "64k",
    maxExpectedBitrateKbps: 900,
  },
  {
    quality: "480p",
    targetShortEdge: 480,
    crf: "25",
    maxrate: "1200k",
    bufsize: "2400k",
    audioBitrate: "96k",
    maxExpectedBitrateKbps: 1600,
  },
  {
    quality: "720p",
    targetShortEdge: 720,
    crf: "23",
    maxrate: "2500k",
    bufsize: "5000k",
    audioBitrate: "128k",
    maxExpectedBitrateKbps: 3200,
  },
];

async function apiJson(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Worker ${path} failed (${res.status}): ${json.error || text.slice(0, 300)}`);
  }
  return json;
}

function probeMedia(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ],
    { encoding: "utf8" }
  );
  const parsed = JSON.parse(out);
  const videoStream = (parsed.streams || []).find((s) => s.codec_type === "video");
  const audioStream = (parsed.streams || []).find((s) => s.codec_type === "audio");
  if (!videoStream) {
    throw new Error("No video stream found in media file");
  }

  let width = Number(videoStream.width || 0);
  let height = Number(videoStream.height || 0);

  // Account for mobile rotation metadata
  let rotation = Number(videoStream.tags?.rotate || 0);
  if (!rotation && Array.isArray(videoStream.side_data_list)) {
    const disp = videoStream.side_data_list.find((d) => typeof d.rotation === "number");
    if (disp) rotation = Number(disp.rotation);
  }
  if (Math.abs(rotation) === 90 || Math.abs(rotation) === 270) {
    [width, height] = [height, width];
  }

  const durationSec = Number(parsed.format?.duration || videoStream.duration || 0);
  const sizeBytes = Number(parsed.format?.size || statSync(filePath).size || 0);
  const bitrateKbps =
    durationSec > 0 ? Math.round((sizeBytes * 8) / durationSec / 1000) : 0;

  return {
    width,
    height,
    durationSec,
    sizeBytes,
    bitrateKbps,
    hasAudio: Boolean(audioStream),
  };
}

function downloadSource(sourceDriveId, destPath) {
  const url = `${API_BASE}/api/internal/transcode/source/${encodeURIComponent(sourceDriveId)}`;
  console.log(`Downloading source video ${sourceDriveId}...`);
  const res = spawnSync(
    "curl",
    [
      "-fSL",
      "-C",
      "-",
      "--retry",
      "5",
      "--retry-delay",
      "3",
      "--retry-all-errors",
      "-H",
      `Authorization: Bearer ${SECRET}`,
      "-o",
      destPath,
      url,
    ],
    { stdio: "inherit" }
  );
  if (res.status !== 0) {
    throw new Error(`curl download exited with status ${res.status}`);
  }
}

function encodeProfile(inputPath, outputPath, meta, profile) {
  const isPortrait = meta.height > meta.width;
  const scaleFilter = isPortrait
    ? `scale=${profile.targetShortEdge}:-2:flags=lanczos`
    : `scale=-2:${profile.targetShortEdge}:flags=lanczos`;

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "warning",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    ...(meta.hasAudio ? ["-map", "0:a:0?"] : ["-an"]),
    "-vf",
    scaleFilter,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-profile:v",
    "main",
    "-level",
    "3.1",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    profile.crf,
    "-maxrate",
    profile.maxrate,
    "-bufsize",
    profile.bufsize,
    "-g",
    "48",
    "-keyint_min",
    "48",
    "-sc_threshold",
    "0",
    ...(meta.hasAudio
      ? ["-c:a", "aac", "-b:a", profile.audioBitrate, "-ac", "2", "-ar", "44100"]
      : []),
    "-movflags",
    "+faststart",
    outputPath,
  ];

  console.log(`Encoding ${profile.quality} (${scaleFilter}, maxrate ${profile.maxrate})...`);
  const res = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed for ${profile.quality} with exit code ${res.status}`);
  }
}

async function uploadToResumableSession(sessionUri, filePath) {
  const totalSize = statSync(filePath).size;
  const fd = openSync(filePath, "r");
  try {
    let offset = 0;
    while (offset < totalSize) {
      const length = Math.min(CHUNK_BYTES, totalSize - offset);
      const buf = Buffer.allocUnsafe(length);
      const bytesRead = readSync(fd, buf, 0, length, offset);
      const slice = bytesRead === length ? buf : buf.subarray(0, bytesRead);
      const end = offset + bytesRead - 1;

      let lastErr = null;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const res = await fetch(sessionUri, {
            method: "PUT",
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(bytesRead),
              "Content-Range": `bytes ${offset}-${end}/${totalSize}`,
            },
            body: slice,
          });

          if (res.status === 308) {
            lastErr = null;
            break;
          }
          if (res.ok) {
            const data = await res.json();
            if (!data.id) {
              throw new Error("Drive upload completed without returning file id");
            }
            return data.id;
          }
          const errText = await res.text().catch(() => "");
          lastErr = new Error(`Drive chunk upload failed (${res.status}): ${errText.slice(0, 200)}`);
          if (res.status < 500 && res.status !== 429) {
            throw lastErr;
          }
        } catch (err) {
          lastErr = err;
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }

      if (lastErr) throw lastErr;
      offset += bytesRead;
    }
    throw new Error("Upload loop ended without completion response from Drive");
  } finally {
    closeSync(fd);
  }
}

async function main() {
  execFileSync("mkdir", ["-p", WORK_DIR]);
  let sourceMeta = { width: 0, height: 0, durationSec: 0 };

  try {
    const begin = await apiJson("/api/internal/transcode/begin", {
      sourceDriveId: SOURCE_DRIVE_ID,
    });
    console.log(
      `Started transcode for "${begin.source.name}" (${(begin.source.sizeBytes / 1048576).toFixed(1)} MB)`
    );

    downloadSource(SOURCE_DRIVE_ID, INPUT_PATH);
    sourceMeta = probeMedia(INPUT_PATH);
    console.log(
      `Source probed: ${sourceMeta.width}x${sourceMeta.height}, ${sourceMeta.durationSec.toFixed(1)}s, ~${sourceMeta.bitrateKbps} kbps, audio=${sourceMeta.hasAudio}`
    );

    const shortEdge = Math.min(sourceMeta.width, sourceMeta.height);
    const selectedProfiles = PROFILES.filter((p) => {
      if (shortEdge > p.targetShortEdge) return true;
      // If source matches this height (e.g. 720p or 360p) only encode if source bitrate is substantially higher
      if (shortEdge >= p.targetShortEdge - 20 && sourceMeta.bitrateKbps > p.maxExpectedBitrateKbps) {
        return true;
      }
      return false;
    });

    if (selectedProfiles.length === 0) {
      console.log("Source is already compact/low-resolution; marking job as skipped.");
      await apiJson("/api/internal/transcode/complete", {
        sourceDriveId: SOURCE_DRIVE_ID,
        status: "skipped",
        sourceWidth: sourceMeta.width,
        sourceHeight: sourceMeta.height,
        durationSec: sourceMeta.durationSec,
        renditions: [],
      });
      return;
    }

    const existingMap = new Map(
      (begin.existingRenditions || []).map((r) => [r.quality, r.renditionDriveId])
    );
    const uploadedRenditions = [];

    for (const profile of selectedProfiles) {
      const outPath = join(WORK_DIR, `out_${profile.quality}.mp4`);
      encodeProfile(INPUT_PATH, outPath, sourceMeta, profile);

      const outMeta = probeMedia(outPath);
      console.log(
        `Encoded ${profile.quality}: ${outMeta.width}x${outMeta.height}, ${(outMeta.sizeBytes / 1048576).toFixed(2)} MB (~${outMeta.bitrateKbps} kbps)`
      );

      // Only keep renditions that genuinely consume less data than the original file
      if (outMeta.sizeBytes >= sourceMeta.sizeBytes * 0.95) {
        console.log(
          `Skipping ${profile.quality} because output (${outMeta.sizeBytes} B) is not smaller than source (${sourceMeta.sizeBytes} B).`
        );
        continue;
      }

      const session = await apiJson("/api/internal/transcode/upload-session", {
        sourceDriveId: SOURCE_DRIVE_ID,
        quality: profile.quality,
        sizeBytes: outMeta.sizeBytes,
        existingRenditionDriveId: existingMap.get(profile.quality),
      });

      const renditionDriveId = await uploadToResumableSession(session.sessionUri, outPath);
      console.log(`Uploaded ${profile.quality} -> Drive ID ${renditionDriveId}`);

      uploadedRenditions.push({
        quality: profile.quality,
        renditionDriveId,
        width: outMeta.width,
        height: outMeta.height,
        sizeBytes: outMeta.sizeBytes,
        bitrateKbps: outMeta.bitrateKbps,
        durationSec: outMeta.durationSec,
      });

      rmSync(outPath, { force: true });
    }

    await apiJson("/api/internal/transcode/complete", {
      sourceDriveId: SOURCE_DRIVE_ID,
      status: uploadedRenditions.length > 0 ? "ready" : "skipped",
      sourceWidth: sourceMeta.width,
      sourceHeight: sourceMeta.height,
      durationSec: sourceMeta.durationSec,
      renditions: uploadedRenditions,
    });

    console.log(`Completed transcode: ${uploadedRenditions.length} rendition(s) registered.`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Transcode failed:", message);
    try {
      await apiJson("/api/internal/transcode/complete", {
        sourceDriveId: SOURCE_DRIVE_ID,
        status: "failed",
        sourceWidth: sourceMeta.width,
        sourceHeight: sourceMeta.height,
        durationSec: sourceMeta.durationSec,
        errorMessage: message,
      });
    } catch (reportErr) {
      console.error("Failed to report transcode failure:", reportErr);
    }
    process.exit(1);
  } finally {
    if (existsSync(WORK_DIR)) {
      rmSync(WORK_DIR, { recursive: true, force: true });
    }
  }
}

void main();
