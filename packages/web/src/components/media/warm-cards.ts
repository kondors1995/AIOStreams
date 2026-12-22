import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { warmImage } from '@/lib/cache/images';
import { tvLayout } from '@/lib/device';
import { isHurried } from '@/lib/input/pace';
import { useItemOptions } from '@/lib/jellyfin/queries';
import { useSession } from '@/lib/jellyfin/session';
import type { BaseItemDto } from '@/lib/jellyfin/types';

/** How long the page is quiet first: no card drawn, and no key pressed. */
const QUIET_MS = 600;
const FRESH_MS = 5 * 60_000;
/** Cards remembered as warm. Their pictures, about 1 MB each, fit in what the TV app keeps decoded unseen. */
const KEPT = 24;

/** Cards not to warm again, by `cardKey`, whether or not it worked. */
const warmed = new Set<string>();
/** Cards whose opened picture is loaded, by `cardKey`. */
const ready = new Set<string>();

function note(set: Set<string>, key: string): void {
  // Put last, as the first is forgotten.
  set.delete(key);
  set.add(key);
  if (set.size > KEPT) set.delete(set.values().next().value!);
}

/** An item can be in rows of two shapes, whose cards open to two sizes. */
export const cardKey = (id: string, width: number) => `${id} ${width}`;

export const isReady = (key: string) => ready.has(key);

export const noteReady = (key: string) => note(ready, key);

/** The cards in rows on screen, the focused row's first, from the focused card on. */
function cardsOnScreen(): HTMLElement[] {
  const focused = document.activeElement;
  const rows = [...document.querySelectorAll('[data-ui=media-row]')].filter(
    (row) => {
      // A kept page is inert, and its boxes still read as on screen.
      if (row.closest('[inert]')) return false;
      const { top, bottom, height } = row.getBoundingClientRect();
      return height > 0 && bottom > 0 && top < innerHeight;
    }
  );
  const at = rows.findIndex((row) => row.contains(focused));
  if (at > 0) rows.unshift(...rows.splice(at, 1));
  return rows.flatMap((row) => {
    const cards = [
      ...row.querySelectorAll<HTMLElement>(
        '[data-ui=media-row-item]:not([data-nav-out]) [data-previews]'
      ),
    ];
    const from = cards.findIndex((card) => card.contains(focused));
    return from > 0 ? [...cards.slice(from), ...cards.slice(0, from)] : cards;
  });
}

/**
 * Fetches what cards in rows show once opened, before focus reaches them, on a
 * TV. Call what it returns as cards are drawn and as focus moves: that stops
 * what runs, and it goes on once the page is quiet.
 */
export function useWarmCards(
  on: boolean,
  widthOf: (card: HTMLElement) => number,
  /** Its opened picture first. */
  picturesOf: (
    item: BaseItemDto,
    width: number
  ) => { src: string | null | undefined; width: number }[]
): () => void {
  const { client } = useSession();
  const queryClient = useQueryClient();
  const options = useItemOptions();
  const latest = React.useRef({ on, options, widthOf, picturesOf });
  latest.current = { on, options, widthOf, picturesOf };
  const state = React.useRef({ timer: 0, run: 0 });
  React.useEffect(() => {
    const { current } = state;
    return () => {
      window.clearTimeout(current.timer);
      current.run++;
    };
  }, [client]);
  return React.useCallback(() => {
    const { current } = state;
    const run = ++current.run;
    window.clearTimeout(current.timer);
    if (!latest.current.on || !tvLayout()) return;
    const start = async () => {
      const cards = cardsOnScreen()
        .slice(0, KEPT)
        .map((card) => {
          const id = card.dataset.previews!;
          const width = latest.current.widthOf(card);
          return { id, width, key: cardKey(id, width) };
        });
      // First, so that warming one of these never forgets another.
      for (const { key } of cards) {
        if (warmed.has(key)) note(warmed, key);
        if (ready.has(key)) note(ready, key);
      }
      for (const { id, width, key } of cards) {
        if (warmed.has(key)) continue;
        try {
          const item = await queryClient.fetchQuery({
            ...latest.current.options(id),
            staleTime: FRESH_MS,
          });
          if (current.run !== run) return;
          const pictures = latest.current.picturesOf(item, width);
          for (const [i, picture] of pictures.entries()) {
            if (picture.src) await warmImage(picture.src, picture.width);
            if (i === 0) noteReady(key);
            if (current.run !== run) return;
          }
        } catch {
          // The card asks again itself as it opens.
          if (current.run !== run) return;
        }
        note(warmed, key);
      }
    };
    const wait = () => {
      if (isHurried()) current.timer = window.setTimeout(wait, QUIET_MS);
      else void start();
    };
    current.timer = window.setTimeout(wait, QUIET_MS);
  }, [queryClient]);
}
