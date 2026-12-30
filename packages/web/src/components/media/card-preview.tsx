import { t } from '@lingui/core/macro';
import React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@aiostreams/ui/core/styling';
import { useMediaQuery } from '@aiostreams/ui/hooks/media-query';
import { SLIDE_RESIZE } from '@aiostreams/ui/carousel';
import { tvLayout } from '@/lib/device';
import { useSession } from '@/lib/jellyfin/session';
import { useItem } from '@/lib/jellyfin/queries';
import { currentHost } from '@/lib/hosts';
import { settings, useSetting } from '@/lib/settings';
import { pageRtl } from '@/lib/direction';
import { easeLayers, GLIDE_MS, glideShift } from '@/lib/input/glide';
import { inOverlay } from '@/lib/input/focus';
import { isHurried, QUICK_MS } from '@/lib/input/pace';
import {
  backdropUrls,
  cardImages,
  landscapeUrls,
  logoUrl,
} from '@/lib/artwork/urls';
import {
  airedLabel,
  duration,
  genreName,
  itemSubtitle,
  itemTitle,
  progressOf,
  remainingMs,
  ticksToMs,
} from '@/lib/format';
import { Artwork, ProgressBar } from './cards';
import { CachedImage } from '@/components/cached-image';
import { Scores, scoresOf } from './scores';
import { TrailerPreview, useTrailersOn } from '@/features/trailers/preview';
import { wholeSentences } from '@/lib/whole-sentences';
import { useLatest } from '@/hooks/use-latest';
import { warmImage } from '@/lib/cache/images';
import { cardKey, isReady, noteReady, useWarmCards } from './warm-cards';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const POINTER_REST_MS = 800;
const FOCUS_REST_MS = 500;
/** How long a card in a row has been open before its picture is drawn, so that it doesn't hold up the glide's start. */
const DRAW_MS = 30;
/** The details take a TV several frames, so they come once the row's glide has ended. */
const SETTLED_MS = GLIDE_MS + 30;
/** How long focus rests before a grid card's preview is fetched and drawn, unseen. */
const READY_MS = 300;
/** The longest a row's card waits for its picture before it opens without. */
const PICTURE_MS = 1500;
/** How long a preview shows its art before its trailer starts. */
const TRAILER_MS = 1500;
/** How long a trailer plays before the details over it fade. */
const DETAILS_MS = 3000;
/** The cards after an opening one that slide, at most: the rest are out of sight. */
const SLIDING = 8;
/** Slower than a row's glide, so that a card is seen to open. */
const OPEN_MS = 400;
const EASE = 'cubic-bezier(0.3, 0, 0.2, 1)';
// A collection's card already shows all it has.
export const previewed = ({ Type }: BaseItemDto) =>
  Type === 'Movie' || Type === 'Series' || Type === 'Episode';

interface Target {
  item: BaseItemDto;
  card: HTMLElement;
  byFocus: boolean;
}

interface Shown extends Target {
  inPlace: boolean;
  opened?: Opened;
}

interface Previews {
  rest(target: Target): void;
  /** Cancels only a waiting preview: an open one covers its card, so leaving the card enters it. */
  leave(): void;
  /** `to` takes focus from the card. */
  blur(to: EventTarget | null): void;
  /** A card that previews was drawn. */
  drawn(): void;
}

const PreviewContext = React.createContext<Previews | null>(null);

/** Whether a row's opened card tells about itself beneath its picture, which the row leaves room for. */
export const useDetailsBelow = () =>
  !!React.useContext(PreviewContext) && tvLayout();

export function useCardPreview(item: BaseItemDto) {
  const previews = React.useContext(PreviewContext);
  const on = previewed(item);
  React.useEffect(() => {
    if (on) previews?.drawn();
  }, [previews, on]);
  if (!previews || !on) return undefined;
  return {
    id: item.Id,
    // Not on enter, which rows scrolling under a still pointer also send.
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse')
        previews.rest({ item, card: e.currentTarget, byFocus: false });
    },
    onPointerLeave: previews.leave,
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if ((e.target as Element).matches(':focus-visible'))
        previews.rest({ item, card: e.currentTarget, byFocus: true });
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) =>
      previews.blur(e.relatedTarget),
  };
}

const LOGO_WIDTH = 480;

/** A thumb usually has the title in it, which the logo would repeat. */
const openedArt: typeof backdropUrls = (client, item, size) =>
  (item.Type === 'Episode' ? landscapeUrls : backdropUrls)(client, item, size);

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const slideOf = (card: HTMLElement) =>
  card.closest<HTMLElement>('[data-ui=media-row-item]');

const frameOf = (card: HTMLElement) =>
  card.querySelector<HTMLElement>('[data-focus-frame]');

function following(slide: HTMLElement): HTMLElement[] {
  const all = [...(slide.parentElement?.children ?? [])];
  const at = all.indexOf(slide);
  return all
    .slice(at + 1, at + 1 + SLIDING)
    .filter((el): el is HTMLElement => el instanceof HTMLElement);
}

function growthOf(frame: HTMLElement): number {
  return Math.max(
    0,
    Math.round((frame.offsetHeight * 16) / 9) - frame.offsetWidth
  );
}

/** Each card's opened width when last measured, for when measuring would cost a layout. */
const openedWidths = new WeakMap<HTMLElement, number>();

const openedWidth = (card: HTMLElement) => {
  const frame = frameOf(card);
  const width = frame ? frame.offsetWidth + growthOf(frame) : 0;
  openedWidths.set(card, width);
  return width;
};

/** Whether the picture `card` opens to is loaded. */
const pictureReady = (card: HTMLElement | null, width?: number) =>
  !!card?.dataset.previews &&
  isReady(cardKey(card.dataset.previews, width ?? openedWidth(card)));

/** Eases cards that a row laid out anew back from `dx` away. All move as far, so none is measured. */
function slideFrom(cards: HTMLElement[], dx: number) {
  if (!dx) return;
  for (const el of cards)
    el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], {
      duration: GLIDE_MS,
      easing: 'ease-out',
    });
}

/** Scrolls a row `over` px on, so that an opened card at its end shows whole. */
function scrollOn(scroller: HTMLElement, over: number) {
  const from = scroller.scrollLeft;
  scroller.scrollLeft = from + over;
  const layer = scroller.firstElementChild;
  if (layer instanceof HTMLElement && layer.hasAttribute('data-glide-layer'))
    easeLayers(layer, 'X', scroller.scrollLeft - from);
}

/** What was measured of a card as it opened, as measuring it again costs a TV a layout. */
interface Opened {
  width: number;
  grow: number;
  radius: number;
  height: number;
  /** Where its frame comes to rest on screen. */
  left: number;
  move?: Animation;
}

/** A TV's or touch screen's row, which glides to focus. A carousel's cards open once focus rests. */
const opensAtOnce = (slide: HTMLElement) =>
  !!slide.closest('[data-nav-self-scroll]');

/**
 * Whether focus goes from one opened card to one that opens too. The widths
 * they swap leave the cards around them where the row's own glide takes them.
 */
const swaps = (from: HTMLElement, to: EventTarget | null) => {
  const slide = slideOf(from);
  if (!(to instanceof Element)) return false;
  const next = to.closest<HTMLElement>('[data-previews]');
  return (
    !!slide?.hasAttribute('data-open') &&
    opensAtOnce(slide) &&
    to.closest('[data-ui=media-row-item]')?.parentElement ===
      slide.parentElement &&
    !isHurried() &&
    pictureReady(next, next ? openedWidths.get(next) : undefined)
  );
};

/**
 * Lays the card out opened as focus reaches it. Its frame starts `from` where
 * the opened card beside it was, standing still as the row glides beneath;
 * with none there, the cards after it slide over.
 */
function openSlide(card: HTMLElement, from: number | null): Opened | undefined {
  const slide = slideOf(card);
  const frame = frameOf(card);
  if (!slide || !frame) return;
  // All measured before anything changes, as each change would lay the page out again.
  const scroller = slide.closest<HTMLElement>('[data-nav-self-scroll]');
  const gliding = (scroller && glideShift(scroller)?.shift[0]) ?? 0;
  const grow = growthOf(frame);
  const height = frame.offsetHeight;
  const slideWidth = slide.offsetWidth;
  const { left } = frame.getBoundingClientRect();
  const over =
    scroller && grow && !pageRtl()
      ? slide.getBoundingClientRect().right +
        grow -
        gliding +
        16 -
        scroller.getBoundingClientRect().right
      : 0;
  const opened: Opened = {
    width: frame.offsetWidth + grow,
    grow,
    height,
    radius: parseFloat(getComputedStyle(frame).borderTopLeftRadius) || 0,
    left: left - gliding - Math.max(0, over),
  };
  slide.style.flexBasis = `${slideWidth + grow}px`;
  slide.style.maxWidth = 'none';
  frame.style.height = `${height}px`;
  frame.style.aspectRatio = 'auto';
  slide.setAttribute('data-open', '');
  if (scroller && over > 0) scrollOn(scroller, over);
  else if (!scroller && grow)
    slide.dispatchEvent(new Event(SLIDE_RESIZE, { bubbles: true }));
  if (still()) return opened;
  if (from === null) slideFrom(following(slide), pageRtl() ? grow : -grow);
  else if (from !== left)
    opened.move = frame.animate(
      [{ transform: `translateX(${from - left}px)` }, { transform: 'none' }],
      { duration: GLIDE_MS, easing: 'ease-out' }
    );
  return opened;
}

/** At once, before focus moves on and its row measures where to scroll. */
function closeSlide({ card, opened }: Shown, swapped = false) {
  const slide = slideOf(card);
  const frame = frameOf(card);
  if (!slide?.hasAttribute('data-open') || !frame || !opened) return;
  for (const layer of slide.querySelectorAll<HTMLElement>(
    '[data-ui=open-card], [data-ui=open-card-details]'
  ))
    layer.style.visibility = 'hidden';
  opened.move?.cancel();
  slide.style.flexBasis = '';
  slide.style.maxWidth = '';
  frame.style.height = '';
  frame.style.aspectRatio = '';
  slide.removeAttribute('data-open');
  slide.removeAttribute('data-trailer');
  slide.removeAttribute('data-details');
  if (!slide.closest('[data-nav-self-scroll]'))
    slide.dispatchEvent(new Event(SLIDE_RESIZE, { bubbles: true }));
  if (!swapped && !still())
    slideFrom(following(slide), pageRtl() ? -opened.grow : opened.grow);
}

export function CardPreviewHost({ children }: { children: React.ReactNode }) {
  const [enabled] = useSetting(settings.interface.cardPreview);
  const pointer = useMediaQuery(
    '(min-width: 1024px) and (hover: hover) and (pointer: fine)'
  );
  const on = enabled && (pointer || tvLayout());
  const [shown, setShown] = React.useState<Shown | null>(null);
  const shownRef = React.useRef(shown);
  shownRef.current = shown;
  const [ready, setReady] = React.useState<Shown | null>(null);
  const pending = React.useRef<Target | null>(null);
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const held = React.useRef<(() => void) | null>(null);
  const { client } = useSession();
  const warmSoon = useWarmCards(on, openedWidth, (item, width) => [
    { src: openedArt(client, item, { maxWidth: width })[0], width },
    {
      src: logoUrl(client, item, { maxWidth: LOGO_WIDTH }),
      // The widest it shows: one decoded smaller would be drawn stretched.
      width: width * 0.6,
    },
  ]);
  const previews = React.useMemo<Previews>(() => {
    let loading: AbortController | undefined;
    const loadPicture = async ({ item, card }: Target) => {
      const width = openedWidth(card);
      const src = openedArt(client, item, { maxWidth: width })[0];
      if (!src || !item.Id) return;
      loading = new AbortController();
      await warmImage(src, width, loading.signal);
      noteReady(cardKey(item.Id, width));
    };
    const release = () => {
      held.current?.();
      held.current = null;
    };
    const cancel = () => {
      loading?.abort();
      timers.current.forEach(clearTimeout);
      timers.current = [];
      pending.current = null;
    };
    // Where the opened card was that a row's next one opens in place of, as focus passes between them.
    let left: number | null = null;
    const shut = (to: EventTarget | null = null) => {
      release();
      cancel();
      const was = shownRef.current;
      left = null;
      if (was?.inPlace) {
        const swapped = swaps(was.card, to);
        if (swapped) left = was.opened?.left ?? null;
        closeSlide(was, swapped);
      }
      shownRef.current = null;
      setShown(null);
      setReady(null);
    };
    // A menu or dialog opened from an opened card gives focus back to it.
    const hold = (card: HTMLElement) => {
      release();
      const land = (e: FocusEvent) => {
        const to = e.target as Element;
        if (card.contains(to)) release();
        else if (!inOverlay(to)) shut(to);
      };
      document.addEventListener('focusin', land);
      held.current = () => document.removeEventListener('focusin', land);
    };
    return {
      rest(target) {
        const known = pending.current ?? shownRef.current;
        if (known?.item === target.item && known.card === target.card) return;
        warmSoon();
        const from = left;
        shut();
        pending.current = target;
        const slide = target.byFocus ? slideOf(target.card) : null;
        const inPlace = !!slide && !!frameOf(target.card);
        const show = () => {
          pending.current = null;
          if (!target.card.isConnected) return;
          const opened = inPlace ? openSlide(target.card, from) : undefined;
          const next = { ...target, inPlace, opened };
          shownRef.current = next;
          setShown(next);
          if (!inPlace) return;
          timers.current.push(setTimeout(() => setReady(next), DRAW_MS));
        };
        const open = () => {
          if (pictureReady(target.card)) return show();
          // Its picture first, as it would open on an empty box.
          const settle = () => {
            if (pending.current === target) show();
          };
          timers.current.push(setTimeout(settle, PICTURE_MS));
          void loadPicture(target).then(settle, settle);
        };
        if (inPlace && opensAtOnce(slide)) {
          // Keys passing by open nothing until they rest.
          if (!isHurried()) return open();
          timers.current.push(setTimeout(open, QUICK_MS));
          return;
        }
        if (target.byFocus && !inPlace)
          timers.current.push(
            setTimeout(() => setReady({ ...target, inPlace }), READY_MS)
          );
        timers.current.push(
          setTimeout(
            inPlace ? open : show,
            target.byFocus ? FOCUS_REST_MS : POINTER_REST_MS
          )
        );
      },
      // A row moving to focus also takes cards from under a still pointer.
      leave: () => {
        if (pending.current && !pending.current.byFocus) cancel();
      },
      blur(to) {
        const was = shownRef.current;
        if (was?.inPlace && to instanceof Element && inOverlay(to))
          hold(was.card);
        else shut(to);
      },
      drawn: warmSoon,
    };
  }, [client, warmSoon]);
  React.useEffect(
    () => () => {
      held.current?.();
      timers.current.forEach(clearTimeout);
      const was = shownRef.current;
      if (was?.inPlace) closeSlide(was);
    },
    []
  );

  const popped = shown && !shown.inPlace ? shown : null;
  React.useEffect(() => {
    if (!popped) return;
    const close = () => setShown(null);
    // A remote's move scrolls after focus begins the next card's wait, which goes on.
    const wheel = () => {
      previews.leave();
      close();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('scroll', close, {
      capture: true,
      passive: true,
    });
    addEventListener('wheel', wheel, { passive: true });
    addEventListener('resize', close);
    addEventListener('keydown', key);
    return () => {
      document.removeEventListener('scroll', close, { capture: true });
      removeEventListener('wheel', wheel);
      removeEventListener('resize', close);
      removeEventListener('keydown', key);
    };
  }, [popped, previews]);

  const frame = on && ready?.inPlace && frameOf(ready.card);
  // A focused grid card's preview is drawn unseen first too.
  const preview = popped ?? (on && ready && !ready.inPlace ? ready : null);
  return (
    <PreviewContext.Provider value={on ? previews : null}>
      {children}
      {on &&
        preview &&
        createPortal(
          <Preview
            target={preview}
            opened={preview === popped}
            onClose={() => setShown(null)}
          />,
          document.body
        )}
      {ready && frame && createPortal(<OpenCard {...ready} />, frame)}
    </PreviewContext.Provider>
  );
}

interface Placement {
  left: number;
  top: number;
  width: number;
  height?: number;
  past?: { left: number; right: number };
}

/** Inside the card's row or grid, so clear of the navigation, and the window. */
function bounds(card: HTMLElement) {
  const box = card
    .closest('[data-ui=media-row], [data-ui=card-grid]')
    ?.getBoundingClientRect();
  return {
    minX: Math.max(8, box?.left ?? 0),
    maxX: Math.min(innerWidth - 8, box?.right ?? innerWidth),
  };
}

/** Centred over the whole card, its title too. */
function place(card: HTMLElement): Placement {
  const frame = frameOf(card) ?? card;
  const r = frame.getBoundingClientRect();
  const whole = card.getBoundingClientRect();
  const { minX, maxX } = bounds(card);
  const width = Math.min(
    r.height > r.width
      ? (whole.height * 1.06 * 16) / 9
      : Math.min(Math.max(r.width * 1.35, r.height * 1.5, 320), 480),
    maxX - minX
  );
  const height = (width * 9) / 16;
  const left = Math.min(
    Math.max(r.left + r.width / 2 - width / 2, minX),
    maxX - width
  );
  const top = Math.min(
    Math.max(whole.top + whole.height / 2 - height / 2, 8),
    innerHeight - height - 8
  );
  return { left, top, width };
}

/** How far a grid's card is drawn from its place, as it slides back from an earlier preview's way. */
function slidBy(card: HTMLElement): number {
  const cell = card.closest<HTMLElement>('[data-ui=card-grid] > *');
  const grid = cell?.parentElement;
  if (!cell || !grid) return 0;
  const place =
    cell.offsetLeft - (cell.offsetParent === grid ? 0 : grid.offsetLeft);
  return (
    cell.getBoundingClientRect().left -
    grid.getBoundingClientRect().left -
    place
  );
}

/** Opened out from its own edge at its picture's height, into room `pushAside` makes. */
function beside(card: HTMLElement): Placement {
  const frame = frameOf(card) ?? card;
  const drawn = frame.getBoundingClientRect();
  const r = new DOMRect(
    drawn.left - slidBy(card),
    drawn.top,
    drawn.width,
    drawn.height
  );
  const { minX, maxX } = bounds(card);
  const width = Math.min(Math.max(r.width, (r.height * 16) / 9), maxX - minX);
  const left = Math.min(
    Math.max(pageRtl() ? r.right - width : r.left, minX),
    maxX - width
  );
  return {
    left,
    top: r.top,
    width,
    height: r.height,
    past: {
      left: Math.max(0, r.left - left),
      right: Math.max(0, left + width - r.right),
    },
  };
}

/**
 * Slides the cards beside a grid card out of its preview's way; moving one to
 * the next line would lay the whole grid out again. Those pushed past the
 * grid's edge fade.
 */
function pushAside(
  card: HTMLElement,
  past: { left: number; right: number }
): () => void {
  const cell = card.closest<HTMLElement>('[data-ui=card-grid] > *');
  const grid = cell?.parentElement;
  if (!cell || !grid) return () => {};
  const box = grid.getBoundingClientRect();
  const moved = [...grid.children].flatMap((el) => {
    if (!(el instanceof HTMLElement) || el === cell) return [];
    // Layout's own line, which the cards' fade-in rise leaves alone.
    if (el.offsetTop !== cell.offsetTop) return [];
    const r = el.getBoundingClientRect();
    const left = r.left - slidBy(el);
    const dx = el.offsetLeft > cell.offsetLeft ? past.right : -past.left;
    if (!dx) return [];
    // One partly past the edge stays, cut there, rather than leave its room empty.
    const out =
      left + r.width + dx <= box.left + 1 || left + dx >= box.right - 1;
    return [{ el, dx, out }];
  });
  const transition = still()
    ? ''
    : // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS
      `transform ${OPEN_MS}ms ${EASE}, opacity ${OPEN_MS}ms ${EASE}`;
  // Cards slid past its edge would widen the page, which a TV's web view zooms out to fit.
  grid.style.overflowX = 'clip';
  for (const { el, dx, out } of moved) {
    el.style.transition = transition;
    el.style.transform = `translateX(${dx}px)`;
    if (out) el.style.opacity = '0';
  }
  return () => {
    for (const { el } of moved) {
      el.style.transform = '';
      el.style.opacity = '';
    }
    setTimeout(() => {
      for (const { el } of moved)
        if (!el.style.transform) el.style.transition = '';
      // Another card's preview may have pushed since.
      const pushed = [...grid.children].some(
        (el) => el instanceof HTMLElement && el.style.transform
      );
      if (!pushed) grid.style.overflowX = '';
    }, OPEN_MS);
  };
}

function useCardTrailer(on: boolean) {
  const allowed = useTrailersOn('cards');
  const [started, setStarted] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  React.useEffect(() => {
    if (!on || !allowed) return;
    const timer = setTimeout(() => setStarted(true), TRAILER_MS);
    return () => clearTimeout(timer);
  }, [on, allowed]);
  return {
    started: started && on && allowed,
    playing,
    setPlaying,
    stop: () => setStarted(false),
  };
}

const PREVIEW_RADIUS = 12;

function Preview({
  target,
  opened = true,
  onClose,
}: {
  target: Target;
  /** False while it is drawn unseen ahead of opening. */
  opened?: boolean;
  onClose(): void;
}) {
  const { client } = useSession();
  const [at] = React.useState(() =>
    target.byFocus ? beside(target.card) : place(target.card)
  );
  const tv = tvLayout();
  const [spot, setSpot] = React.useState<HTMLDivElement | null>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const poster = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (!opened || !at.past) return;
    const unpush = pushAside(target.card, at.past);
    target.card.setAttribute('data-previewed', '');
    return () => {
      unpush();
      target.card.removeAttribute('data-previewed');
    };
  }, [at, opened, target.card]);
  React.useLayoutEffect(() => {
    const { past } = at;
    if (!opened || !past || still()) return;
    const timing = { duration: OPEN_MS, easing: EASE };
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS
    const round = `round ${PREVIEW_RADIUS}px`;
    box.current?.animate(
      [
        { clipPath: `inset(0 ${past.right}px 0 ${past.left}px ${round})` },
        { clipPath: `inset(0 ${round})` },
      ],
      timing
    );
    poster.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
      ...timing,
      fill: 'forwards',
    });
  }, [at, opened]);
  const trailer = useCardTrailer(opened);
  const open = () => {
    target.card.querySelector<HTMLElement>('a[href], button')?.click();
    onClose();
  };
  // The app's video over it takes the pointer, which the page then sees leave.
  const lifted = trailer.playing && !!currentHost().player;
  const latest = useLatest({ onClose, open });
  React.useEffect(() => {
    if (!lifted) return;
    const move = (e: PointerEvent) => {
      const r = box.current?.getBoundingClientRect();
      if (
        !r ||
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        latest.current.onClose();
    };
    document.addEventListener('pointermove', move);
    const stop = currentHost().videoFrame?.((m) => {
      if (!('x' in m) && m.event === 'tap') latest.current.open();
    });
    return () => {
      document.removeEventListener('pointermove', move);
      stop?.();
    };
  }, [lifted, latest]);
  return (
    <div
      ref={box}
      aria-hidden
      data-ui="card-preview"
      data-type={target.item.Type}
      data-trailer={trailer.playing || undefined}
      style={{ left: at.left, top: at.top, width: at.width, height: at.height }}
      className={cn(
        'fixed z-30 cursor-pointer overflow-hidden rounded-xl bg-gray-900 shadow-[0_24px_48px_-12px_rgb(0_0_0/0.85)] ring-1 ring-white/10',
        !at.past &&
          'duration-200 ease-out animate-in fade-in-0 zoom-in-90 motion-reduce:animate-none',
        target.byFocus && 'outline outline-2 outline-[var(--ring)]',
        tv && 'pointer-events-none',
        !opened && 'invisible'
      )}
      onPointerLeave={(e) => e.pointerType === 'mouse' && !lifted && onClose()}
      onClick={open}
      onContextMenu={(e) => {
        e.preventDefault();
        target.card.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: e.clientX,
            clientY: e.clientY,
          })
        );
        onClose();
      }}
    >
      <div ref={setSpot} className={cn(at.height && 'h-full')}>
        <PreviewBody
          listed={target.item}
          trailer={trailer.playing}
          fill={!!at.height}
        />
      </div>
      {at.past && !still() && (
        // The card's poster over its own spot, fading as the preview opens out of it.
        <div
          ref={poster}
          className="absolute inset-y-0"
          style={{
            left: at.past.left,
            width: at.width - at.past.left - at.past.right,
          }}
        >
          <Artwork
            src={(width) =>
              cardImages(client, target.item, 'poster', { maxWidth: width })
            }
            alt=""
          />
        </div>
      )}
      {trailer.started && spot && (
        <TrailerPreview
          item={target.item}
          spot={spot}
          radius={PREVIEW_RADIUS}
          over
          onShown={trailer.setPlaying}
          onEnded={trailer.stop}
        />
      )}
    </div>
  );
}

/** The opened card's layer, fading in over its frame in place of the frame's own parts. */
function OpenCard({ item, card, opened }: Shown) {
  // Not a state, which would draw the card twice over.
  const spot = React.useRef<HTMLDivElement>(null);
  const trailer = useCardTrailer(true);
  const [settled, setSettled] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLED_MS);
    return () => clearTimeout(timer);
  }, []);
  React.useEffect(() => {
    slideOf(card)?.toggleAttribute('data-trailer', trailer.playing);
  }, [card, trailer.playing]);
  const below = tvLayout() ? frameOf(card)?.parentElement : null;
  React.useLayoutEffect(() => {
    // In place of its caption.
    if (below) slideOf(card)?.setAttribute('data-details', '');
  }, [below, card]);
  return (
    <div
      ref={spot}
      data-ui="open-card"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] duration-200 ease-out animate-in fade-in-0 motion-reduce:animate-none"
    >
      <PreviewBody
        listed={item}
        trailer={trailer.playing}
        fill
        width={opened?.width}
        details={settled}
        below={!!below}
      />
      {below &&
        createPortal(
          <DetailsBelow
            listed={item}
            top={opened?.height ?? 0}
            width={opened?.width ?? 0}
            brief={!!card.closest('[data-brief]')}
          />,
          below
        )}
      {trailer.started && spot.current && (
        <TrailerPreview
          item={item}
          spot={spot.current}
          radius={opened?.radius ?? 0}
          onShown={trailer.setPlaying}
          onEnded={trailer.stop}
        />
      )}
    </div>
  );
}

/** A row's items leave out the overview and genres, but hold the latest watch state. */
function usePreviewed(listed: BaseItemDto): BaseItemDto {
  const { data } = useItem(listed.Id ?? '');
  return { ...(data ?? listed), UserData: listed.UserData };
}

const genresOf = (item: BaseItemDto, most: number) =>
  item.Type === 'Episode'
    ? ''
    : (item.Genres ?? []).slice(0, most).map(genreName).join(' · ');

function metaOf(item: BaseItemDto): [string, React.ReactNode][] {
  const episode = item.Type === 'Episode';
  // A show's progress and running time aren't one video's.
  const series = item.Type === 'Series';
  const leftMs = progressOf(item) && !series ? remainingMs(item) : 0;
  const left = leftMs ? duration(leftMs) : '';
  const runtime = series ? '' : duration(ticksToMs(item.RunTimeTicks));
  const parts: [string, React.ReactNode][] = [
    ['year', !episode && item.ProductionYear],
    ['aired', episode && airedLabel(item)],
    ['score', scoresOf(item).length ? <Scores item={item} max={3} /> : null],
    ['length', left ? t`${left} left` : runtime],
    ['rating', item.OfficialRating],
  ];
  return parts.filter(([, part]) => part);
}

function MetaParts({ parts }: { parts: [string, React.ReactNode][] }) {
  return parts.map(([name, part], i) => (
    <React.Fragment key={name}>
      {i > 0 && (
        <span data-ui="meta-separator" className="text-gray-500">
          •
        </span>
      )}
      <span data-name={name}>{part}</span>
    </React.Fragment>
  ));
}

/** What four lines of an overview hold, for each pixel of their width. */
const CHARS_PER_PX = 0.45;

/** An opened card's details on a TV: off its picture, at a size read from a sofa. */
const DetailsBelow = React.memo(function DetailsBelow({
  listed,
  top,
  width,
  brief,
}: {
  listed: BaseItemDto;
  top: number;
  width: number;
  brief: boolean;
}) {
  const item = usePreviewed(listed);
  const episode = item.Type === 'Episode';
  const meta = metaOf(item);
  const genres = genresOf(item, 2);
  if (genres) meta.push(['genres', genres]);
  return (
    <div
      data-ui="open-card-details"
      style={{ top }}
      className="pointer-events-none absolute inset-x-0 space-y-0.5 px-0.5 text-base leading-6 text-gray-300 duration-100 animate-in fade-in-0 motion-reduce:animate-none"
    >
      {episode && (
        <p
          data-ui="card-preview-episode"
          className="truncate font-semibold text-white"
        >
          {itemSubtitle(item)}
        </p>
      )}
      <div
        data-ui="card-preview-meta"
        // Only the genres, its last part, give way.
        className="flex h-6 items-center gap-x-2 overflow-hidden whitespace-nowrap [&>[data-name=genres]]:shrink [&>[data-name=genres]]:truncate [&>span]:shrink-0"
      >
        <MetaParts parts={meta} />
      </div>
      {item.Overview && !brief && (
        <p
          data-ui="card-preview-overview"
          className="line-clamp-4 text-gray-300"
        >
          {wholeSentences(item.Overview, width * CHARS_PER_PX)}
        </p>
      )}
    </div>
  );
});

function PreviewBody({
  listed,
  trailer = false,
  fill = false,
  width,
  details = true,
  below = false,
}: {
  listed: BaseItemDto;
  /** Its trailer plays beneath: the art gives way, and the details soon after. */
  trailer?: boolean;
  fill?: boolean;
  /** Known ahead, so that its art needn't wait to be measured. */
  width?: number;
  /** False while only its art shows. */
  details?: boolean;
  /** Its text is beneath it, so its picture has only the title. */
  below?: boolean;
}) {
  const { client } = useSession();
  const item = usePreviewed(listed);
  const [quiet, setQuiet] = React.useState(false);
  React.useEffect(() => {
    if (!trailer) return setQuiet(false);
    const timer = setTimeout(() => setQuiet(true), DETAILS_MS);
    return () => clearTimeout(timer);
  }, [trailer]);
  const logo = logoUrl(client, item, { maxWidth: LOGO_WIDTH });
  const [failedLogo, setFailedLogo] = React.useState<string>();
  const episode = item.Type === 'Episode';
  const progress = progressOf(item);
  const meta = below ? [] : metaOf(item);
  const genres = below ? '' : genresOf(item, 3);
  const fade = 'transition-opacity duration-500';

  return (
    <div className={cn('relative', fill ? 'h-full' : 'aspect-video')}>
      <div className={cn('absolute inset-0', fade, trailer && 'opacity-0')}>
        <Artwork
          src={
            width
              ? openedArt(client, item, { maxWidth: width })
              : (drawn) => openedArt(client, item, { maxWidth: drawn })
          }
          eager={!!width}
          alt=""
        />
      </div>
      {details && (
        <div
          className={cn(
            'absolute -inset-px',
            fade,
            '[animation-duration:200ms] animate-in fade-in-0 motion-reduce:animate-none',
            quiet && 'opacity-0'
          )}
        >
          {/* Past the box's clip: at a fractional size the shade can stop a row short. */}
          <div
            className={cn(
              'absolute inset-0 bg-gradient-to-t',
              below
                ? 'from-black/70 to-black/0 to-50%'
                : 'from-black/95 via-black/55 to-black/0'
            )}
          />
          <div className="absolute inset-x-0 bottom-0 space-y-1.5 px-4 pb-4">
            {logo && failedLogo !== logo ? (
              <CachedImage
                data-ui="card-preview-logo"
                src={logo}
                alt={itemTitle(item)}
                onError={() => setFailedLogo(logo)}
                className="max-h-10 w-auto max-w-[60%] object-contain object-left rtl:object-right"
              />
            ) : (
              <p
                data-ui="card-preview-title"
                className="line-clamp-1 text-lg font-bold"
              >
                {itemTitle(item)}
              </p>
            )}
            {episode && !below && (
              <p
                data-ui="card-preview-episode"
                className="line-clamp-1 text-sm font-semibold"
              >
                {itemSubtitle(item)}
              </p>
            )}
            {meta.length > 0 && (
              <div
                data-ui="card-preview-meta"
                className="flex flex-wrap items-center gap-x-2 text-xs text-gray-300"
              >
                <MetaParts parts={meta} />
              </div>
            )}
            {genres && (
              <p
                data-ui="card-preview-genres"
                className="line-clamp-1 text-xs text-gray-400"
              >
                {genres}
              </p>
            )}
            {item.Overview && !below && (
              <p
                data-ui="card-preview-overview"
                className="line-clamp-2 text-xs text-gray-300"
              >
                {item.Overview}
              </p>
            )}
          </div>
          {progress != null && progress > 0 && (
            <ProgressBar percent={progress} />
          )}
        </div>
      )}
    </div>
  );
}
