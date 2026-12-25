/* eslint-disable lingui/no-unlocalized-strings -- codec names and release tags */
import type { MediaStream, SourceInfo } from '@/lib/jellyfin/types';

/** 2018's. Earlier TVs decode DTS. */
const NO_DTS_SINCE_TIZEN = 4;
/**
 * What Samsung's TVs since 2018 have no decoder for. Listed, as the app's
 * renderer answers `canPlayType` with nothing and the player leaves such audio
 * out without failing.
 */
const NO_AUDIO: Record<string, string> = {
  dts: 'DTS',
  dca: 'DTS',
  truehd: 'TrueHD',
  mlp: 'TrueHD',
};
/** Release tags of audio they do decode, which can sit beside a TrueHD or DTS track. */
const PLAYABLE_AUDIO_TAGS = ['DD+', 'DD', 'AAC', 'FLAC', 'OPUS', 'PCM'];
const DV_TAGS = ['DV', 'DV Only', 'HDR+DV'];
// shortcut: by year, though 2020's 8K TVs decode AV1; ask the TV itself if one of those is used.
const AV1_SINCE_TIZEN = 6;

const codecOf = (stream: MediaStream) => stream.Codec?.toLowerCase() ?? '';

/** A server may send one tag alone, or none. */
const tagList = (tags: unknown) =>
  ([] as unknown[]).concat(tags ?? []).map(String);

type Streams = Pick<SourceInfo, 'MediaStreams'>;

const inFile = (source: Streams) =>
  (source.MediaStreams ?? []).filter(
    (s) => s.Type === 'Audio' && s.DeliveryMethod !== 'External'
  );

export interface Unplayable {
  /** What the TV can't decode. */
  label: string;
  /** False where only the release's name tells: the file may hold another track that plays. */
  sure: boolean;
}

/**
 * Whether playback may carry on by itself into a version with the verdict
 * `next` from one with `current`. One that only may not play, which would be
 * silent, gives way to an `other` that does, unless this one is as unsure.
 */
export const mayFollow = (
  next: Unplayable | null,
  current: Unplayable | null,
  other: boolean
): boolean => !next || !!current?.sure || (!next.sure && (!!current || !other));

const surely = (label: string): Unplayable => ({ label, sure: true });

/** What a Samsung TV can't play in `source`, or null when it can or there's no telling. */
export function unplayableOnSamsung(
  source: SourceInfo,
  tizenVersion: string
): Unplayable | null {
  // A list of versions comes without their streams, only with the release's tags.
  const tags = source.aiostreams;
  const video = source.MediaStreams?.find((s) => s.Type === 'Video');
  const range = video?.VideoRangeType;
  // Every kind: those with an HDR10 layer failed on a TV too.
  const dolbyVision = range
    ? /^DOVI/i.test(range)
    : tagList(tags?.visualTags).some((t) => DV_TAGS.includes(t));
  if (dolbyVision) return surely('Dolby Vision');
  const videoCodec = video?.Codec ?? tags?.encode;
  if (
    videoCodec?.toLowerCase() === 'av1' &&
    parseFloat(tizenVersion) < AV1_SINCE_TIZEN
  )
    return surely('AV1');
  if (!(parseFloat(tizenVersion) >= NO_DTS_SINCE_TIZEN)) return null;
  const audioTags = tagList(tags?.audioTags);
  if (audioTags.some((t) => PLAYABLE_AUDIO_TAGS.includes(t))) return null;
  const codecs = inFile(source).map(codecOf);
  // AIOStreams makes tracks up from the name of a file nobody has opened.
  const sure = !tags || tags.mediaInfoQuality === 'probe';
  // Unplayable only when no track plays, an unknown one counting as playable.
  // Tracks may come with no codec at all, for a file the server hasn't read.
  if (codecs.some(Boolean))
    return codecs.every((c) => NO_AUDIO[c])
      ? { label: NO_AUDIO[codecs[0]], sure }
      : null;
  if (audioTags.includes('TrueHD')) return { label: 'TrueHD', sure };
  return audioTags.some((t) => t.startsWith('DTS'))
    ? { label: 'DTS', sure }
    : null;
}

/**
 * The server's entries for the `count` audio tracks a TV's player lists. Both
 * keep the file's order, but the player leaves out what it can't decode; where
 * the lists still differ in length, a place may not be the same track.
 */
export function listedAudio(source: Streams, count: number): MediaStream[] {
  const all = inFile(source);
  if (all.length === count) return all;
  const decoded = all.filter((s) => !NO_AUDIO[codecOf(s)]);
  return decoded.length === count ? decoded : [];
}
