import type JASSUB from '@aiostreams/jassub';
import {
  overlayCanvas,
  type LayerStart,
  type PictureSurface,
  type ShownFrame,
  type SubtitleLayer,
} from './surface';

export const canDrawAss = () =>
  typeof Worker === 'function' &&
  typeof WebAssembly === 'object' &&
  typeof HTMLCanvasElement.prototype.transferControlToOffscreen === 'function';

/** A Matroska block's fields and its time in the file. */
export interface AssEvent {
  text: string;
  startMs: number;
  endMs: number;
}

export type AssSource = { url: string } | { header: string };

export interface AssLayer extends SubtitleLayer {
  /** Events libass already has are skipped. */
  addEvents(events: AssEvent[]): void;
  addFonts(fonts: Uint8Array[]): void;
}

/** Fed events this long past are pruned; seeking back feeds them again. */
export const PRUNE_AFTER_MS = 60_000;

let modules: boolean | undefined;
/** Whether the engine starts module workers (Chromium 80): one that doesn't never reads `type`. */
function moduleWorkers(): boolean {
  if (modules !== undefined) return modules;
  modules = false;
  try {
    new Worker('data:,', {
      get type() {
        modules = true;
        return 'module' as const;
      },
    }).terminate();
  } catch {
    // Chromium 69 reads `type`, then throws on a module worker.
    modules = false;
  }
  return modules;
}

/**
 * JASSUB comes with a `requestVideoFrameCallback` polyfill it only needs when
 * given a video. It goes again, so the app's own stand-ins stay in charge.
 */
async function importJassub() {
  const video = HTMLVideoElement.prototype;
  const own = 'requestVideoFrameCallback' in video;
  const jassub = await import('@aiostreams/jassub');
  if (!own) {
    Reflect.deleteProperty(video, 'requestVideoFrameCallback');
    Reflect.deleteProperty(video, 'cancelVideoFrameCallback');
  }
  return jassub;
}

/** See `libass-legacy/build.sh`. */
const legacyBuild = () => ({
  // One core draws them: under half the pixels of 1080p, scaled up by the canvas.
  // shortcut: a fixed 720, to be measured on the TV against heavy typesetting.
  maxRenderHeight: 720,
  wasmUrl: new URL(
    '../../../libass-legacy/jassub-worker-legacy.wasm',
    import.meta.url
  ).href,
  wasmWorkerUrl: new URL(
    '../../../libass-legacy/jassub-worker-legacy.js',
    import.meta.url
  ).href,
});

export function assLayer(
  surface: PictureSurface,
  source: AssSource,
  start: LayerStart,
  onFail: (error: unknown) => void
): AssLayer {
  const { canvas, place, unwatch } = overlayCanvas(surface);

  let delayMs = start.delayMs;
  let height = start.height;
  let destroyed = false;
  let jassub: JASSUB | null = null;
  let created: JASSUB | null = null;
  let frame: ShownFrame | null = null;
  let stopFrames = () => {};
  let waitingEvents: AssEvent[] = [];
  let waitingFonts: Uint8Array[] = [];
  const feed = (target: JASSUB, events: AssEvent[]) => {
    for (const { text, startMs, endMs } of events)
      void target.renderer.processChunk(text, startMs, endMs - startMs);
  };

  const draw = (repaint = false) => {
    if (!frame || !jassub) return;
    void jassub
      .manualRender({ ...frame, expectedDisplayTime: 0 }, repaint)
      .catch(() => {});
  };
  const onFrame = (next: ShownFrame) => {
    const sized = frame?.width === next.width && frame.height === next.height;
    const same = sized && frame?.mediaTime === next.mediaTime;
    frame = next;
    if (!sized) place();
    if (!same) draw();
  };

  void importJassub()
    .then(async ({ default: JASSUB }) => {
      if (destroyed) return;
      created = new JASSUB({
        canvas,
        ...('url' in source
          ? { subUrl: source.url }
          : { subContent: source.header }),
        queryFonts: false,
        // A 2020 Samsung TV (Chromium 69): no module workers, no newer WebAssembly.
        ...(!moduleWorkers() && legacyBuild()),
      });
      created.timeOffset = -delayMs / 1000;
      await created.ready;
      if (destroyed) return;
      void created.renderer.setLinePosition(height);
      if ('header' in source)
        void created.renderer.configurePrune(PRUNE_AFTER_MS);
      if (waitingFonts.length)
        void created.renderer.addFonts(waitingFonts.splice(0));
      feed(created, waitingEvents.splice(0));
      jassub = created;
      stopFrames = surface.frames(onFrame);
    })
    .catch((error: unknown) => {
      if (!destroyed) onFail(error);
    });

  return {
    addEvents(events) {
      if (jassub) feed(jassub, events);
      else waitingEvents.push(...events);
    },
    addFonts(fonts) {
      if (!fonts.length) return;
      if (jassub) void jassub.renderer.addFonts(fonts);
      else waitingFonts.push(...fonts);
    },
    setDelay(ms) {
      delayMs = ms;
      if (created) created.timeOffset = -ms / 1000;
      draw(true);
    },
    setHeight(percent) {
      if (percent === height) return;
      height = percent;
      if (jassub) void jassub.renderer.setLinePosition(percent);
    },
    // JASSUB has no font scale.
    setScale() {},
    place,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopFrames();
      unwatch();
      if (created) void created.destroy();
      else canvas.remove();
    },
  };
}
