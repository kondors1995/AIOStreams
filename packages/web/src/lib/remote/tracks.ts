import { sameLanguage, spokenLanguage } from '@/lib/languages';
import { listedAudio } from '@/lib/playback/samsung';
import type { Track } from '@/lib/playback/controller';
import type { MediaStream } from '@/lib/jellyfin/types';

export type TrackKind = 'audio' | 'subtitle';

/**
 * The version's own streams of a kind, in file order, beside the player's.
 * `placed` are those the player's go by place with, or none.
 */
function ownOf(streams: MediaStream[], tracks: Track[], kind: TrackKind) {
  if (kind === 'audio')
    return {
      streams: streams.filter((s) => s.Type === 'Audio' && !s.IsExternal),
      tracks,
      placed: listedAudio({ MediaStreams: streams }, tracks.length),
    };
  const own = streams.filter((s) => s.Type === 'Subtitle' && !s.IsExternal);
  const files = tracks.filter((t) => t.origin === 'file');
  return {
    streams: own,
    tracks: files,
    placed: own.length === files.length ? own : [],
  };
}

/** An audio stream's by its name first, as the player's tracks are listed. */
const languageIn = (kind: TrackKind, stream: MediaStream) =>
  kind === 'audio'
    ? spokenLanguage(stream.Title ?? undefined, stream.Language ?? undefined)
    : stream.Language;

/**
 * The player's track for a server's stream index: null turns subtitles off,
 * undefined finds none. A file's own track goes by its place among them where
 * the lists match, else by language.
 */
export function trackForIndex(
  streams: MediaStream[],
  tracks: Track[],
  kind: TrackKind,
  index: number
): string | null | undefined {
  if (kind === 'subtitle' && index < 0) return null;
  const server = tracks.find((t) => t.id === `server:${index}`);
  if (server) return server.id;
  const own = ownOf(streams, tracks, kind);
  const at = own.placed.findIndex((s) => s.Index === index);
  if (at >= 0) return own.tracks[at].id;
  const stream = own.streams.find((s) => s.Index === index);
  const lang = stream && languageIn(kind, stream);
  return lang
    ? own.tracks.find((t) => sameLanguage(lang, t.lang))?.id
    : undefined;
}

export function indexForTrack(
  streams: MediaStream[],
  tracks: Track[],
  kind: TrackKind,
  id: string | null
): number | undefined {
  if (id === null) return kind === 'subtitle' ? -1 : undefined;
  const server = /^server:(-?\d+)$/.exec(id);
  if (server) return Number(server[1]);
  const own = ownOf(streams, tracks, kind);
  const at = own.tracks.findIndex((t) => t.id === id);
  if (at < 0) return undefined;
  if (own.placed.length) return own.placed[at].Index ?? undefined;
  const lang = own.tracks[at].lang;
  return lang
    ? (own.streams.find((s) => sameLanguage(lang, languageIn(kind, s)))
        ?.Index ?? undefined)
    : undefined;
}
