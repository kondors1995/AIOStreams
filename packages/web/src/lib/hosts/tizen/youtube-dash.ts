/* eslint-disable lingui/no-unlocalized-strings -- YouTube's formats and console notes */
import {
  dashAddress,
  dashManifest,
  type DashStream,
} from '@/lib/playback/dash';

/**
 * A trailer's separate H.264 and AAC files as a DASH manifest, for the page's
 * video to play through Shaka (`playback/dash.ts`). A 2020 Samsung TV's AVPlay
 * plays YouTube's HLS on its smallest size, and hls.js starts there too; this
 * plays 1080p from the start, as YouTube's own TV app does.
 */

/** The TV's own size; above it a file only costs the connection. */
const MAX_HEIGHT = 1080;

interface Range {
  start: string;
  end: string;
}

interface Format {
  itag?: number;
  url?: string;
  mimeType?: string;
  bitrate?: number;
  width?: number;
  height?: number;
  initRange?: Range;
  indexRange?: Range;
  approxDurationMs?: string;
  audioTrack?: { audioIsDefault?: boolean };
}

function stream(format: Format): DashStream | null {
  const { url, mimeType, initRange, indexRange } = format;
  const [, mime, codecs] =
    /^([^;]+);\s*codecs="([^"]+)"/.exec(mimeType ?? '') ?? [];
  if (!url || !mime || !codecs || !initRange || !indexRange) return null;
  const ranges = [
    initRange.start,
    initRange.end,
    indexRange.start,
    indexRange.end,
  ].map(Number);
  if (!ranges.every(Number.isFinite)) return null;
  return {
    id: String(format.itag ?? codecs),
    url,
    mime,
    codecs,
    bandwidth: format.bitrate ?? 0,
    width: format.width,
    height: format.height,
    init: { start: Number(initRange.start), end: Number(initRange.end) },
    index: { start: Number(indexRange.start), end: Number(indexRange.end) },
  };
}

/** A DASH manifest of the H.264 sizes up to 1080p and the default AAC audio, or null. */
export function dashOf(adaptiveFormats: readonly unknown[]): string | null {
  const formats = adaptiveFormats as Format[];
  const video = formats
    .filter(
      (f) =>
        f.mimeType?.startsWith('video/mp4') &&
        f.mimeType.includes('avc1') &&
        !!f.height &&
        f.height <= MAX_HEIGHT
    )
    .map(stream)
    .filter((s): s is DashStream => !!s);
  const aac = formats.filter(
    (f) => f.mimeType?.startsWith('audio/mp4') && f.mimeType.includes('mp4a')
  );
  // The video's own language over a dub, then the fullest AAC (itag 140).
  const chosen =
    aac
      .filter((f) => f.audioTrack?.audioIsDefault !== false)
      .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0] ?? aac[0];
  const audio = chosen ? stream(chosen) : null;
  const durationMs = Number(
    formats.find((f) => f.approxDurationMs)?.approxDurationMs ?? 0
  );
  if (!video.length || !audio || !durationMs) return null;
  return dashAddress(dashManifest(durationMs, video, [audio]));
}
