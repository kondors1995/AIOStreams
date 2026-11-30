import { t } from '@lingui/core/macro';
import { plainCueText, type SubtitleCue } from '@/lib/subtitles/cues';
import {
  embeddedSubtitles,
  readsOwnSubtitles,
  type EmbeddedSubtitles,
} from '@/lib/subtitles/embedded';
import type { FileSubtitle } from '@/lib/subtitles/file-subtitle';
import { subtitleHeight, subtitleScale } from '@/lib/subtitles/style';
import type { PictureSurface, SubtitleLayer } from '@/lib/subtitles/surface';
import { ofType, ownTrackLabel } from '@/lib/playback/controller';
import {
  drawSubtitle,
  EMBEDDED as OWN,
  fetchCues,
  ownLines,
  ownSubtitleTrack,
  ownTrackLost,
  readOwnCues,
} from '@/lib/playback/page-subtitles';
import {
  liveUserAgent,
  type EngineFactory,
  type EngineFile,
  type EngineState,
  type EngineTrack,
  type ServerSubtitle,
  type VideoFrame,
} from '@/lib/playback/engine';
import type { MediaStream, SourceInfo } from '@/lib/jellyfin/types';
import type { AvPlay } from '.';
import { cappedBandwidth, trailerAdaptiveInfo } from './trailer-cap';

interface AvTrack {
  index: number;
  language?: string;
  codec?: string;
  label: string;
  /** The server's entry for it, where it names one. */
  stream?: MediaStream;
}

const AVPLAY = 'embedded:';
const TICK_MS = 250;
/** Samsung's TVs since 2018 can't decode it. */
const DTS = /dts/i;
/** AVPlay lists no more subtitles than this. */
const MAX_TEXT_TRACKS = 30;

function tracksOf(
  av: AvPlay,
  type: 'AUDIO' | 'TEXT',
  source: SourceInfo
): AvTrack[] {
  const listed = av.getTotalTrackInfo().filter((t) => t.type === type);
  const inFile = ofType(source, type === 'AUDIO' ? 'Audio' : 'Subtitle').filter(
    (s) => s.DeliveryMethod !== 'External'
  );
  // Both list a file's tracks in order, so a place is the same track; where
  // the lists differ it may not be. The server's numbers aren't the file's.
  const same =
    inFile.length === listed.length ||
    (type === 'TEXT' &&
      listed.length === MAX_TEXT_TRACKS &&
      inFile.length > MAX_TEXT_TRACKS);
  return listed.map((t, i) => {
    let info: Record<string, string> = {};
    try {
      info = JSON.parse(t.extra_info) ?? {};
    } catch {}
    const stream = same ? inFile[i] : undefined;
    const own = [info.language, info.track_lang]
      .find((l) => typeof l === 'string' && l.trim())
      ?.trim();
    // A subtitle's own is cut to two letters and can be wrong (Finnish comes as
    // `fr`); audio's holds, where the server's can be a guess from the name.
    const language =
      (type === 'AUDIO' ? own || stream?.Language : stream?.Language || own) ??
      undefined;
    const codec = info.fourCC;
    return {
      index: t.index,
      language,
      codec,
      stream,
      label: ownTrackLabel(
        stream?.Title ?? (type === 'AUDIO' ? codec : undefined),
        language,
        i + 1
      ),
    };
  });
}

/** The bitrate a trailer's 1080p variants top out at, or null to leave it uncapped. */
async function trailerCap(url: string): Promise<number | null> {
  const late = new Promise<null>((done) => setTimeout(() => done(null), 1500));
  const read = fetch(url)
    .then((r) => (r.ok ? r.text() : ''))
    .then((master) => cappedBandwidth(master))
    .catch(() => null);
  return Promise.race([read, late]);
}

function errorMessage(error: unknown): string {
  const code = String((error as { name?: string } | null)?.name ?? error);
  if (/CONNECTION|NETWORK|INVALID_URI|TIMEOUT/i.test(code))
    return t`the TV could not load the stream`;
  if (/NOT_SUPPORTED|UNSUPPORTED/i.test(code))
    return t`the TV cannot play this format`;
  return t`the TV's player failed (${code})`;
}

function videoSizeOf(av: AvPlay): { width: number; height: number } | null {
  try {
    const video = av.getCurrentStreamInfo().find((t) => t.type === 'VIDEO');
    const info = JSON.parse(video?.extra_info ?? '{}') as Record<
      string,
      string
    >;
    const width = Number(info.Width ?? info.width);
    const height = Number(info.Height ?? info.height);
    return width && height ? { width, height } : null;
  } catch {
    return null;
  }
}

/**
 * Samsung's own player, drawn beneath the page through an
 * `application/avplayer` object. Of a file's subtitles it lists and reads only
 * plain text, without languages, and it draws none and can't fetch them. So the
 * page lists the file's own tracks from the file, and draws text from its text,
 * and styled scripts and PGS pictures over the picture. Its volume is the TV's.
 */
/** The engine that opened AVPlay last, which alone may close it. */
let openedBy: object | null = null;

export const avPlayEngine: EngineFactory = (emit) => {
  const self = {};
  const av = window.webapis!.avplay!;
  const audioControl = window.tizen?.tvaudiocontrol;
  const report = (state: EngineState) => emit({ type: 'state', state });
  let file: EngineFile | null = null;
  let subtitles: ServerSubtitle[] = [];
  let position = 0;
  // When AVPlay last said where it was, and whether it was playing on.
  let positionAt = 0;
  let playing = false;
  let videoSize: { width: number; height: number } | null = null;
  let object: HTMLObjectElement | null = null;
  let liftHeight = subtitleHeight();
  let sizeScale = subtitleScale();
  let layer: SubtitleLayer | null = null;
  let assFailed = false;
  let embedded: EmbeddedSubtitles | null = null;
  // The file's own subtitle tracks the page can show, once read.
  let ownTracks: FileSubtitle[] | null = null;
  let audioTracks: AvTrack[] = [];
  let textTracks: AvTrack[] = [];
  let prepared = false;
  let ownCues: SubtitleCue[] = [];
  let stopOwnText = () => {};
  // Tracks whose reads failed for good, which AVPlay draws as text instead.
  const lost = new Set<string>();
  const moved = new Set<() => void>();
  let delayMs = 0;
  let externalCues: SubtitleCue[] = [];
  let embeddedCue: SubtitleCue | null = null;
  let subtitle: string | null = null;
  // No other call may reach AVPlay until a seek reports back.
  let seeking = false;
  let nextSeek: number | null = null;
  let queued: (() => void)[] = [];
  // AVPlay refuses a track choice until it plays; the last of each kind waits.
  const waiting = new Map<'AUDIO' | 'TEXT', () => void>();
  // Whether the page asked for AVPlay's own subtitle text.
  let avPlayText = false;
  let teardown = () => {};
  const run = (fn: () => void) => {
    if (seeking) queued.push(fn);
    else fn();
  };
  const choose = (kind: 'AUDIO' | 'TEXT', fn: () => void) =>
    run(() => {
      try {
        fn();
        waiting.delete(kind);
      } catch {
        waiting.set(kind, fn);
      }
    });
  let frame: VideoFrame | null = null;
  // AVPlay places its picture in a 1920x1080 space, whatever the screen.
  const place = () => {
    const sx = 1920 / innerWidth;
    const sy = 1080 / innerHeight;
    const r = frame ?? { x: 0, y: 0, width: innerWidth, height: innerHeight };
    // AVPlay refuses a rect past the screen's edges.
    const width = Math.min(Math.round(r.width * sx), 1920);
    const height = Math.min(Math.round(r.height * sy), 1080);
    av.setDisplayRect(
      Math.min(Math.max(Math.round(r.x * sx), 0), 1920 - width),
      Math.min(Math.max(Math.round(r.y * sy), 0), 1080 - height),
      width,
      height
    );
  };

  // AVPlay letterboxes its picture in the whole window, under the page.
  const surface: PictureSurface = {
    box() {
      const { innerWidth: w, innerHeight: h } = window;
      if (!videoSize) return { x: 0, y: 0, width: w, height: h };
      const scale = Math.min(w / videoSize.width, h / videoSize.height);
      const width = videoSize.width * scale;
      const height = videoSize.height * scale;
      return { x: (w - width) / 2, y: (h - height) / 2, width, height };
    },
    zIndex: () => 'auto',
    insert: (canvas) =>
      object ? object.after(canvas) : document.body.prepend(canvas),
    frames(shown) {
      let frame = 0;
      let lastMs = 0;
      const tick = () => {
        // Between AVPlay's reports its clock runs on, as it only plays at 1x.
        let ms = playing ? position + performance.now() - positionAt : position;
        // A report a little behind the estimate isn't a step back.
        if (playing && ms < lastMs && lastMs - ms < TICK_MS * 2) ms = lastMs;
        lastMs = ms;
        const { width, height } = videoSize ?? surface.box();
        shown({ mediaTime: ms / 1000, width, height });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    },
    watch(onMoved) {
      moved.add(onMoved);
      window.addEventListener('resize', onMoved);
      return () => {
        moved.delete(onMoved);
        window.removeEventListener('resize', onMoved);
      };
    },
  };

  const showText = () => {
    const at = position - delayMs;
    const cues = [...externalCues, ...ownCues, embeddedCue].filter(
      (c): c is SubtitleCue => !!c && c.startMs <= at && at < c.endMs
    );
    emit({
      type: 'subtitle-text',
      text: cues.map((c) => plainCueText(c.text)).join('\n'),
    });
  };

  const seekTo = (ms: number) => {
    position = ms;
    positionAt = performance.now();
    emit({ type: 'position', positionMs: ms });
    if (seeking) {
      nextSeek = ms;
      return;
    }
    seeking = true;
    const done = () => {
      seeking = false;
      const next = nextSeek;
      nextSeek = null;
      if (next !== null) return seekTo(next);
      const fns = queued;
      queued = [];
      fns.forEach((fn) => fn());
    };
    try {
      av.seekTo(ms, done, done);
    } catch {
      done();
    }
  };

  /** AVPlay lists a file's plain text tracks alone, in the file's order. */
  const avPlayTrackOf = (track: FileSubtitle): AvTrack | undefined => {
    const texts = ownTracks?.filter((t) => t.kind === 'text') ?? [];
    const at = texts.indexOf(track);
    const same =
      texts.length === textTracks.length ||
      (textTracks.length === MAX_TEXT_TRACKS && texts.length > MAX_TEXT_TRACKS);
    return same ? textTracks[at] : undefined;
  };

  const listTracks = () => {
    const tracks: EngineTrack[] = [
      ...audioTracks.map((t) => ({
        id: String(t.index),
        type: 'audio' as const,
        label: t.label,
        lang: t.language,
        title: t.stream?.Title ?? undefined,
        unplayable: DTS.test(t.codec ?? ''),
      })),
      ...(ownTracks?.length
        ? ownTracks.map(ownSubtitleTrack)
        : textTracks.map((t) => ({
            id: `${AVPLAY}${t.index}`,
            type: 'subtitle' as const,
            label: t.label,
            lang: t.language,
            title: t.stream?.Title ?? undefined,
            forced: t.stream?.IsForced,
            hearingImpaired: t.stream?.IsHearingImpaired,
          }))),
    ];
    emit({ type: 'tracks', tracks });
  };

  const setSubtitle = (id: string | null) => {
    subtitle = id;
    externalCues = [];
    embeddedCue = null;
    ownCues = [];
    stopOwnText();
    stopOwnText = () => {};
    layer?.destroy();
    layer = null;
    report({ subtitle: id });
    const reading = id && lost.has(id) ? null : embedded;
    const markLost = () => {
      lost.add(id!);
      setSubtitle(id);
    };
    const picked = drawSubtitle(
      id,
      {
        own: ownTracks ?? [],
        embedded: reading,
        server: subtitles,
      },
      surface,
      { delayMs, height: liftHeight, scale: sizeScale },
      {
        assFailed,
        onAssFail() {
          assFailed = true;
          setSubtitle(id);
        },
        onLost: markLost,
      }
    );
    layer = picked.layer;
    const own = picked.own;
    let native = own
      ? avPlayTrackOf(own)
      : textTracks.find((t) => `${AVPLAY}${t.index}` === id);
    if (picked.drawn) native = undefined;
    else if (own && reading && !native)
      stopOwnText = readOwnCues(reading, own.number, ownCues, {
        read: showText,
        lost(error) {
          ownTrackLost(error);
          markLost();
        },
      });
    avPlayText = !!native;
    if (!native) embeddedCue = null;
    choose('TEXT', () => {
      if (native) av.setSelectTrack('TEXT', native.index);
      av.setSilentSubtitle(!native);
    });
    if (own || native || picked.drawn || !picked.server) return showText();
    fetchCues(picked.server.url, (read) => {
      if (subtitle !== id) return;
      externalCues = read;
      showText();
    });
  };

  return {
    load(next) {
      teardown();
      file = next;
      subtitles = next.subtitles;
      position = next.startMs;
      delayMs = next.subtitleDelayMs;
      subtitle = null;
      externalCues = [];
      embeddedCue = null;
      seeking = false;
      nextSeek = null;
      queued = [];
      waiting.clear();
      avPlayText = false;
      report({
        volume: (audioControl?.getVolume() ?? 100) / 100,
        muted: audioControl?.isMute() ?? false,
      });
      positionAt = performance.now();
      playing = false;
      videoSize = null;
      ownTracks = null;
      audioTracks = [];
      textTracks = [];
      prepared = false;
      lost.clear();
      if (readsOwnSubtitles(next.source)) {
        const opened = embeddedSubtitles(next.url, next.headers);
        embedded = opened;
        void opened.subtitles.then((found) => {
          if (embedded !== opened) return;
          ownTracks = found;
          if (!prepared) return;
          listTracks();
          const shown = textTracks.findIndex(
            (t) => `${AVPLAY}${t.index}` === subtitle
          );
          const texts = ownTracks.filter((t) => t.kind === 'text');
          if (shown >= 0 && texts.length === textTracks.length)
            setSubtitle(`${OWN}${texts[shown].number}`);
        });
      }
      const shown = document.createElement('object');
      object = shown;
      shown.type = 'application/avplayer';
      // The video shows through all beneath the object, so it sits under the page's background.
      shown.style.cssText =
        'position:fixed;left:0;top:0;width:100%;height:100%;z-index:-20';
      document.body.prepend(shown);

      const onPrepared = () => {
        videoSize = videoSizeOf(av);
        moved.forEach((onMoved) => onMoved());
        audioTracks = tracksOf(av, 'AUDIO', next.source);
        textTracks = tracksOf(av, 'TEXT', next.source);
        prepared = true;
        const duration = av.getDuration();
        if (duration) report({ durationMs: duration });
        const current = av
          .getCurrentStreamInfo()
          .find((t) => t.type === 'AUDIO')?.index;
        report({ audio: current === undefined ? null : String(current) });
        void (embedded?.listed() ?? Promise.resolve()).then(() => {
          if (file !== next) return;
          listTracks();
          emit({ type: 'loaded' });
        });
        if (next.startMs) seekTo(next.startMs);
        if (next.paused) return report({ paused: true });
        run(() => {
          av.play();
          report({ paused: false });
        });
      };

      try {
        // Another engine's file gives way, as AVPlay plays one at a time.
        if (av.getState() !== 'NONE') {
          av.stop();
          av.close();
        }
        openedBy = self;
        av.open(next.url);
        av.setListener({
          onbufferingstart: () => report({ waiting: true }),
          onbufferingcomplete: () => report({ waiting: false }),
          onstreamcompleted: () => emit({ type: 'ended' }),
          onerror: (type: string) =>
            emit({ type: 'failed', error: errorMessage(type) }),
          onsubtitlechange: (duration: number, text: string) => {
            // AVPlay turns a file's first subtitle on by itself.
            if (!avPlayText) return;
            const at = position;
            // AVPlay breaks lines with <br> and ends a line, or an empty one, with control characters.
            const line = text
              .replace(/<br\s*\/?>/gi, '\n')
              .replace(/[\0\r]/g, '')
              .trim();
            embeddedCue = line
              ? { startMs: at, endMs: at + Number(duration), text: line }
              : null;
            showText();
          },
        });
        place();
        av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
        if (next.source.IsInfiniteStream)
          av.setStreamingProperty('USER_AGENT', liveUserAgent(next.headers));
        const prepare = () =>
          av.prepareAsync(onPrepared, (error) =>
            emit({ type: 'failed', error: errorMessage(error) })
          );
        // AVPlay starts a trailer's playlist on its smallest size and stays
        // there, so it starts on its highest, held at 1080p.
        if (/^https:\/\/[^/]+\.googlevideo\.com\//.test(next.url))
          void trailerCap(next.url).then((cap) => {
            if (file !== next || openedBy !== self) return;
            try {
              av.setStreamingProperty('ADAPTIVE_INFO', trailerAdaptiveInfo(cap));
              prepare();
            } catch (error) {
              emit({ type: 'failed', error: errorMessage(error) });
            }
          });
        else prepare();
      } catch (error) {
        emit({ type: 'failed', error: errorMessage(error) });
      }

      const tick = setInterval(() => {
        if (seeking) return;
        const state = av.getState();
        if (state !== 'PLAYING' && state !== 'PAUSED') return;
        waiting.forEach((fn, kind) => {
          try {
            fn();
            waiting.delete(kind);
          } catch {}
        });
        position = av.getCurrentTime();
        positionAt = performance.now();
        playing = state === 'PLAYING';
        if (playing) embedded?.setPlaying(true);
        embedded?.setPosition(position, null);
        emit({ type: 'position', positionMs: position });
        report({ started: true, paused: !playing });
        showText();
      }, TICK_MS);

      // Samsung's rule for an app sent to the background and back.
      const onVisibility = () => {
        try {
          if (document.hidden) av.suspend();
          else av.restore();
        } catch {}
      };
      document.addEventListener('visibilitychange', onVisibility);
      audioControl?.setVolumeChangeListener((volume) =>
        report({ volume: volume / 100 })
      );

      teardown = () => {
        clearInterval(tick);
        document.removeEventListener('visibilitychange', onVisibility);
        audioControl?.unsetVolumeChangeListener();
        if (openedBy === self)
          try {
            openedBy = null;
            // While AVPlay is still open, or its subtitle layer can stay on screen.
            av.setSilentSubtitle(true);
            av.setListener({});
            if (!['NONE', 'IDLE'].includes(av.getState())) av.stop();
            av.close();
          } catch {}
        layer?.destroy();
        layer = null;
        stopOwnText();
        stopOwnText = () => {};
        ownCues = [];
        embedded?.close();
        embedded = null;
        shown.remove();
        object = null;
      };
    },
    close() {
      teardown();
      teardown = () => {};
    },
    setPaused: (paused) =>
      run(() => {
        if (paused) av.pause();
        else av.play();
        position = av.getCurrentTime();
        positionAt = performance.now();
        playing = !paused;
        report({ paused });
      }),
    seek: seekTo,
    setVolume(volume, muted) {
      audioControl?.setVolume(Math.round(volume * 100));
      audioControl?.setMute(muted);
    },
    // A refusal mustn't throw out of the loaded event; it waits for play.
    setAudio: (id) =>
      choose('AUDIO', () => av.setSelectTrack('AUDIO', Number(id))),
    setSubtitle,
    setSubtitles(next) {
      subtitles = next;
    },
    setSubtitleDelay(ms) {
      delayMs = ms;
      showText();
      layer?.setDelay(ms);
    },
    setStyle({ subtitleStyle, height }) {
      liftHeight = height;
      sizeScale = subtitleScale(subtitleStyle);
      layer?.setHeight(height);
      layer?.setScale(sizeScale);
    },
    // Always beneath the page, which shows it where it draws nothing.
    setFrame(next) {
      frame = next;
      if (object)
        run(() => {
          try {
            place();
          } catch {}
        });
    },
    ...ownLines(() => embedded),
    ownVolume: true,
  };
};
