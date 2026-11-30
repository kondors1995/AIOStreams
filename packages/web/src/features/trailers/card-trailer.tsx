import React from 'react';
import { cn } from '@aiostreams/ui/core/styling';
import { useItem } from '@/lib/jellyfin/queries';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import { capHeight, isDash, playDash } from '@/lib/playback/dash';
import { trailerZoom } from '@/lib/playback/bars';
import {
  trailersOf,
  useTrailerPlayback,
  youTubeId,
} from '@/lib/playback/trailers';

/** A card's trailer starts once this much is buffered: it is short, and the connection fast. */
const TRAILER_START_SECONDS = 0.5;
/** And keeps this far ahead: card trailers load for a card that may be left, so little. */
const TRAILER_BUFFER_SECONDS = 8;
/** A card draws its trailer small; past this a TV only pays for it. */
const TRAILER_HEIGHT = 720;

/**
 * A title's trailer in its card, in a `<video>` inside the card's own clipped
 * box (the fork's open cards' player, kept for Samsung TVs, where the app's
 * own player draws a small picture in the wrong place). Shaka plays a DASH one
 * (`playback/dash.ts`), held to 720p; the video is drawn larger than the card
 * to crop the black bars YouTube's frames carry (`playback/bars.ts`). One that
 * won't play gives way to the title's next before it starts; one failing
 * after, or ending, calls `onEnded`. The card's box must be its own layer
 * (`will-change: transform`): a 2020 TV plays the sound alone otherwise.
 */
export function CardTrailer({
  item,
  onShown,
  onEnded,
}: {
  item: BaseItemDto;
  onShown(playing: boolean): void;
  onEnded(): void;
}) {
  const details = useItem(item.Id ?? '');
  const trailers = details.data ? trailersOf(details.data) : [];
  const [at, setAt] = React.useState(0);
  const trailer = trailers[at];
  const playback = useTrailerPlayback(trailer?.url);
  const url = playback.data?.kind === 'video' ? playback.data.url : null;
  const unplayable =
    playback.isError || (!!playback.data && playback.data.kind !== 'video');
  const noneLeft = !!details.data && at >= trailers.length;
  const latest = React.useRef({ onShown, onEnded });
  latest.current = { onShown, onEnded };
  React.useEffect(() => {
    if (unplayable) setAt((i) => i + 1);
  }, [unplayable, trailer?.url]);
  React.useEffect(() => {
    if (noneLeft) latest.current.onEnded();
  }, [noneLeft]);
  const video = React.useRef<HTMLVideoElement>(null);
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => latest.current.onShown(shown), [shown]);
  // How much larger than the card the video is drawn, `contain`-fitted as
  // YouTube's own frames are; unknown, it is `cover`ed at the card's size.
  const [zoom, setZoom] = React.useState<number | null>(null);
  const trailerUrl = trailer?.url;
  React.useEffect(() => {
    setZoom(null);
    const id = trailerUrl ? youTubeId(trailerUrl) : null;
    if (!id) return;
    let gone = false;
    void trailerZoom(id).then((found) => {
      if (!gone) setZoom(found);
    });
    return () => {
      gone = true;
    };
  }, [trailerUrl]);
  React.useEffect(() => {
    const el = video.current;
    if (!el || !url) return;
    let gone = false;
    let played = false;
    let failed = false;
    let stop = () => {};
    // Once: a fault can reach here from both the video and Shaka.
    const fail = () => {
      if (gone || failed) return;
      failed = true;
      setShown(false);
      if (played) latest.current.onEnded();
      else setAt((i) => i + 1);
    };
    const onPlaying = () => {
      played = true;
      setShown(true);
    };
    const ended = () => {
      setShown(false);
      latest.current.onEnded();
    };
    // A TV refusing to start it with sound starts it muted instead.
    const onCanPlay = () => {
      if (el.paused)
        el.play().catch(() => {
          el.muted = true;
          void el.play().catch(() => {});
        });
    };
    el.addEventListener('playing', onPlaying);
    el.addEventListener('ended', ended);
    el.addEventListener('canplay', onCanPlay);
    el.addEventListener('error', fail);
    if (isDash(url))
      stop = playDash(el, capHeight(url, TRAILER_HEIGHT), fail, {
        startSeconds: TRAILER_START_SECONDS,
        bufferSeconds: TRAILER_BUFFER_SECONDS,
      });
    else {
      el.preload = 'auto';
      el.src = url;
    }
    return () => {
      gone = true;
      stop();
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('ended', ended);
      el.removeEventListener('canplay', onCanPlay);
      el.removeEventListener('error', fail);
      el.pause();
      el.removeAttribute('src');
      el.load();
    };
  }, [url]);
  return (
    <video
      // Its own for each trailer: Shaka lets go of the last one after this one starts.
      key={url}
      ref={video}
      data-ui="card-trailer"
      playsInline
      // Larger than the card and centred, its overflow clipped by the card.
      style={{
        width: `${(zoom ?? 1) * 100}%`,
        height: `${(zoom ?? 1) * 100}%`,
        left: `${(1 - (zoom ?? 1)) * 50}%`,
        top: `${(1 - (zoom ?? 1)) * 50}%`,
      }}
      className={cn(
        // max-w-none: the base styles cap a video at its container's width, which would leave a
        // zoomed one's far edge uncovered.
        'pointer-events-none absolute max-w-none transition-opacity duration-500',
        zoom === null ? 'object-cover' : 'object-contain',
        shown ? 'opacity-100' : 'opacity-0'
      )}
    />
  );
}
