import React from 'react';
import { useRouter } from '@tanstack/react-router';
import { mergeRefs } from '@aiostreams/ui/core/utils';
import { tvLayout, useTouchScreen } from '@/lib/device';
import { settings, useSetting, type PosterLine } from '@/lib/settings';
import { useDetailsBelow } from '../card-preview';
import { CarouselRow, RowNav } from './carousel';
import { LoadingCard, useHeld } from './loading';
import { NativeRow } from './native';
import { useRushed } from './rushed';
import { ITEM_WIDTH, Placeholder, Slide, type RowShape } from './slide';
import { useWindow, within } from './window';

const RUSHED_CARDS = 2;

/** A poster caption's height, which a `--row-card-h` cap leaves room for. A TV's lines are larger (styles.css). */
const posterText = (lines: PosterLine[]) =>
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS
  `calc(${lines.length ? '0.5rem' : '0rem'}${lines.includes('title') ? ` + ${tvLayout() ? 1.5 : 1.25}rem` : ''}${lines.includes('year') ? ` + ${tvLayout() ? 1.5 : 1}rem` : ''})`;

/** An opened card's details, four lines of its overview with them; an episode's name takes a line more. */
const DETAILS_HEIGHT = { poster: '8.5rem', square: '8.5rem', wide: '10rem' };
const BRIEF_HEIGHT = '5rem';

/** Per history entry, so a fresh visit to the page starts the row over. */
function useEntryKey(id: string | undefined) {
  const router = useRouter();
  const [entry] = React.useState(() => {
    const location = router.state.location;
    return location.state.__TSR_key ?? location.href;
  });
  return id ? `${entry}|${id}` : undefined;
}

/** A titled, draggable row of cards that pages as it nears its end. */
export function MediaRow({
  id,
  title,
  header,
  shape,
  itemClass,
  loading = false,
  waiting = false,
  loadingMore,
  onEndReached,
  startIndex,
  details,
  action,
  rowRef,
  children,
}: {
  id?: string;
  title?: React.ReactNode;
  /** Shown as it is in place of a title. */
  header?: React.ReactNode;
  shape: RowShape;
  /** Replaces the shape's card width, for rows of something else. */
  itemClass?: string;
  loading?: boolean;
  /** Not fetching yet, out of sight, so one still placeholder holds its place. */
  waiting?: boolean;
  loadingMore?: boolean;
  onEndReached?: () => void;
  /** Read once, so the row stays put as its items change. */
  startIndex?: number;
  /** What its cards tell about themselves as they open, if they do; `brief` leaves out the overview. */
  details?: 'full' | 'brief';
  action?: React.ReactNode;
  rowRef?: React.Ref<HTMLElement>;
  children?: React.ReactNode;
}) {
  const restoreKey = useEntryKey(id);
  const [start] = React.useState(startIndex ?? 0);
  const [lines] = useSetting(settings.interface.posterLines);
  const width = itemClass ?? ITEM_WIDTH[shape];
  const items = React.useMemo(
    () => React.Children.toArray(children),
    [children]
  );
  const empty = !loading && !items.length;
  const { drawn, fading, onView } = useWindow(items.length, start, shape);
  const section = React.useRef<HTMLElement>(null);
  const ref = React.useMemo(() => mergeRefs([section, rowRef]), [rowRef]);
  const rushed = useRushed(section, !loading && !empty);
  const [held, setHeld] = useHeld(section, loading, items, start);
  // A finger scrolls a plain scroller on the compositor; Embla is for a mouse to drag.
  const touch = useTouchScreen();
  const detailsBelow = useDetailsBelow();
  // Focus would be lost with the row it is on.
  if (empty && !held) return null;
  const native = tvLayout() || touch;
  const placeholder = (
    <Placeholder shape={shape} still={waiting || rushed || empty} />
  );
  const placeholders = (count: number) =>
    Array.from({ length: count }, (_, i) => (
      <Slide key={`placeholder-${i}`} className={width}>
        {placeholder}
      </Slide>
    ));
  const card = (child: React.ReactNode, i: number) => {
    if (!within(drawn, i)) return <Slide key={i} className={width} />;
    if (rushed && !within([start, start + RUSHED_CARDS], i))
      return (
        <Slide key={i} className={width}>
          {placeholder}
        </Slide>
      );
    return (
      <Slide key={i} className={width} fade={within(fading, i) ? i : undefined}>
        {child}
      </Slide>
    );
  };
  const cards =
    loading || empty
      ? [
          <Slide key="loading" className={width}>
            <LoadingCard onHeld={setHeld}>{placeholder}</LoadingCard>
          </Slide>,
          ...placeholders(waiting || empty ? 0 : 7),
        ]
      : [...items.map(card), ...placeholders(loadingMore ? 4 : 0)];
  const head = (
    <div className="-me-4 flex items-center justify-between gap-3 pe-4 lg:-me-10">
      {title ? (
        <h2
          data-ui="media-row-title"
          data-nav="skip"
          // Room inside the truncating box for a link's focus outline.
          className="-m-1 min-w-0 truncate p-1 text-lg font-semibold sm:text-xl"
        >
          {title}
        </h2>
      ) : (
        <div className="min-w-0">{header}</div>
      )}
      <div className="flex flex-none items-center gap-2">
        {action && (
          <div data-ui="media-row-action" className="flex">
            {action}
          </div>
        )}
        {!native && <RowNav />}
      </div>
    </div>
  );
  return (
    <section
      ref={ref}
      data-ui="media-row"
      data-row={id}
      data-shape={shape}
      data-brief={details === 'brief' || undefined}
      data-nav-group
      data-nav-box
      data-nav-resume
      style={{ '--poster-text': posterText(lines) } as React.CSSProperties}
    >
      {native ? (
        <>
          {head}
          <NativeRow
            restoreKey={restoreKey}
            start={start}
            onEnd={onEndReached}
            onView={onView}
            cardsKey={`${cards.length} ${drawn} ${rushed}`}
            below={
              !detailsBelow || !details
                ? undefined
                : details === 'brief'
                  ? BRIEF_HEIGHT
                  : DETAILS_HEIGHT[shape]
            }
          >
            {cards}
          </NativeRow>
        </>
      ) : (
        <CarouselRow
          restoreKey={restoreKey}
          start={start}
          head={head}
          onEnd={onEndReached}
          onView={onView}
        >
          {cards}
        </CarouselRow>
      )}
    </section>
  );
}
