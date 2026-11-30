import { plural, t } from '@lingui/core/macro';
import { formatLocale } from './i18n';
import { settings } from './settings';
import { appBridge } from './hosts/shell/bridge';
import type { BaseItemDto } from './jellyfin/types';

export const TICKS_PER_MS = 10_000;

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/** Made once per locale and options, as making one is far slower than using it. */
export function dateFormat(
  options?: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const locale = formatLocale();
  const key = `${locale} ${JSON.stringify(options)}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, format);
  }
  return format;
}

/** As `toLocaleString` has it for a bad date, which `format` throws on. */
const dated = (format: Intl.DateTimeFormat, date: Date | number) =>
  Number.isNaN(+date) ? String(new Date(date)) : format.format(date);

export function ticksToMs(ticks: number | null | undefined): number {
  return ticks ? Math.round(ticks / TICKS_PER_MS) : 0;
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return h
    ? `${h}:${mm}:${String(s).padStart(2, '0')}`
    : `${mm}:${String(s).padStart(2, '0')}`;
}

export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes <= 0) return '';
  if (minutes < 60)
    return t({ comment: 'Minutes, as in 45m', message: `${minutes}m` });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest
    ? t({
        comment: 'Hours and minutes, as in 1h 15m',
        message: `${hours}h ${rest}m`,
      })
    : t({ comment: 'Hours, as in 2h', message: `${hours}h` });
}

export function relativeTime(at: number | null | undefined): string {
  if (!at) return '';
  const diff = Date.now() - at;
  if (diff < 60_000) return t`just now`;
  if (diff >= 7 * 86_400_000) return dated(dateFormat(), at);
  const [count, unit] =
    diff < 3_600_000
      ? [Math.floor(diff / 60_000), 'minute' as const]
      : diff < 86_400_000
        ? [Math.floor(diff / 3_600_000), 'hour' as const]
        : [Math.floor(diff / 86_400_000), 'day' as const];
  // Chromium 69 (2020 Samsung TVs) has no RelativeTimeFormat.
  if (!Intl.RelativeTimeFormat)
    return unit === 'minute'
      ? plural(count, { one: '# minute ago', other: '# minutes ago' })
      : unit === 'hour'
        ? plural(count, { one: '# hour ago', other: '# hours ago' })
        : plural(count, { one: '# day ago', other: '# days ago' });
  return new Intl.RelativeTimeFormat(formatLocale(), {
    style: 'short',
  }).format(-count, unit);
}

/** `S01E04`, or `E04` for absolute numbering. */
export function episodeCode(
  season: number | null | undefined,
  episode: number | null | undefined
): string {
  if (episode == null) return '';
  const e = String(episode).padStart(2, '0');
  if (season == null)
    return t({ comment: 'An episode number, as in E04', message: `E${e}` });
  const s = String(season).padStart(2, '0');
  return t({
    comment: 'A season and episode number, as in S01E04',
    message: `S${s}E${e}`,
  });
}

/** The line under a title: the episode for an episode, the year otherwise. */
export function itemSubtitle(item: BaseItemDto): string {
  if (item.Type === 'Program') {
    const at = item.StartDate ? airTime(item.StartDate) : null;
    return [item.ChannelName, at].filter(Boolean).join(' · ');
  }
  if (item.Type === 'Episode') {
    const code = episodeCode(item.ParentIndexNumber, item.IndexNumber);
    return [code, item.Name].filter(Boolean).join(' · ');
  }
  return item.ProductionYear ? String(item.ProductionYear) : '';
}

export function itemTitle(item: BaseItemDto): string {
  return (item.Type === 'Episode' && item.SeriesName) || item.Name || '';
}

/** The title with the episode for an episode, for another player's window. */
export function fullTitle(item: BaseItemDto): string {
  return [itemTitle(item), item.Type === 'Episode' && itemSubtitle(item)]
    .filter(Boolean)
    .join(' · ');
}

export function progressOf(item: BaseItemDto): number | null {
  const pct = item.UserData?.PlayedPercentage;
  if (pct != null && pct > 0) return Math.min(100, pct);
  const pos = item.UserData?.PlaybackPositionTicks;
  if (pos && item.RunTimeTicks)
    return Math.min(100, (pos / item.RunTimeTicks) * 100);
  return null;
}

export function remainingMs(item: BaseItemDto): number {
  const total = ticksToMs(item.RunTimeTicks);
  const pos = ticksToMs(item.UserData?.PlaybackPositionTicks);
  return total > pos ? total - pos : 0;
}

/** Tells apart libraries that share a name, such as two "Popular" catalogs. */
export function libraryLabel(
  view: Pick<BaseItemDto, 'CollectionType'>
): string | undefined {
  switch (view.CollectionType) {
    case 'movies':
      return t`Movies`;
    case 'tvshows':
      return t`Shows`;
    case 'boxsets':
      return t`Collections`;
    default:
      return undefined;
  }
}

const DAY_MS = 86_400_000;

/**
 * Why Jellyfin can't play an episode: unaired when it is dated in the future,
 * missing otherwise.
 */
export function unavailableKind(
  item: BaseItemDto
): 'unaired' | 'missing' | null {
  if (item.LocationType !== 'Virtual') return null;
  const at = item.PremiereDate ? Date.parse(item.PremiereDate) : NaN;
  return Number.isNaN(at) || at > Date.now() ? 'unaired' : 'missing';
}

/** A playable episode yet to air, unless the setting treats it as aired. */
export const airsLater = (item: BaseItemDto) =>
  settings.next.markUnaired.read() &&
  item.Type === 'Episode' &&
  item.LocationType !== 'Virtual' &&
  !!item.PremiereDate &&
  Date.parse(item.PremiereDate) > Date.now();

export const isUnaired = (item: BaseItemDto) =>
  unavailableKind(item) === 'unaired' || airsLater(item);

/** What the app may pick by itself, such as the next episode to play. */
export const pickable = (item: BaseItemDto) =>
  !unavailableKind(item) && !airsLater(item);

export function unavailableLabel(item: BaseItemDto): string | null {
  const kind = unavailableKind(item);
  return kind === 'unaired' ? t`Unaired` : kind && t`Missing`;
}

/** A title no addon has details for, which the server names by its id. */
export function lacksDetails(item: BaseItemDto): boolean {
  return (
    (item as { aiostreams?: { noMeta?: boolean } }).aiostreams?.noMeta === true
  );
}

export type EpisodeMark = 'filler' | 'recap';

/** Marks a server with the `fillers` feature puts on an episode. */
export function episodeMarks(item: BaseItemDto): EpisodeMark[] {
  const marks = (item as { aiostreams?: { filler?: boolean; recap?: boolean } })
    .aiostreams;
  return [
    ...(marks?.filler === true ? (['filler'] as const) : []),
    ...(marks?.recap === true ? (['recap'] as const) : []),
  ];
}

export const markLabel = (mark: EpisodeMark) =>
  mark === 'filler' ? t`Filler` : t`Recap`;

/** `20 Jan 2008` */
export function shortDate(iso: string): string {
  return dated(
    dateFormat({ day: 'numeric', month: 'short', year: 'numeric' }),
    airDay(iso)
  );
}

/**
 * Jellyfin stores a date without a time as midnight UTC, written with seven
 * zeroes; a time from a JavaScript server has three, so its midnight is real.
 */
function dateOnly(iso: string): boolean {
  return !iso.includes('T') || /T00:00:00(\.0{7})?Z$/.test(iso);
}

/** The local day something airs; a date without a time keeps its own day. */
export function airDay(iso: string): Date {
  const at = new Date(iso);
  return dateOnly(iso)
    ? new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
    : new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

export function airTime(iso: string): string | null {
  if (dateOnly(iso)) return null;
  return clockTime(new Date(iso));
}

/**
 * The hours the user picked, or on Automatic the system's own choice where an
 * app sends it, which a web view's formats ignore.
 */
export function hourCycle(): Pick<Intl.DateTimeFormatOptions, 'hourCycle'> {
  const picked = settings.interface.timeFormat.read();
  const hours24 = picked === 'auto' ? appBridge()?.hours24 : picked === '24';
  return hours24 === undefined ? {} : { hourCycle: hours24 ? 'h23' : 'h12' };
}

/** `7:30 PM` or `19:30` */
export const clockTime = (at: Date | number) =>
  dated(dateFormat({ hour: 'numeric', minute: '2-digit', ...hourCycle() }), at);

/** `Sun, 28 Sep` */
export function dayLabel(iso: string): string {
  return dated(
    dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }),
    airDay(iso)
  );
}

/** `today`, `tomorrow`, `in 6 days` or `in 3 weeks`, counted in calendar days. */
export function untilLabel(iso: string): string {
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round(
    (midnight(airDay(iso)) - midnight(new Date())) / DAY_MS
  );
  const [count, unit] =
    days < 14
      ? [days, 'day' as const]
      : [Math.round(days / 7), 'week' as const];
  // Chromium 69 (2020 Samsung TVs) has no RelativeTimeFormat.
  if (!Intl.RelativeTimeFormat) {
    const n = Math.abs(count);
    if (unit === 'day') {
      if (count === 0) return t`today`;
      if (count === 1) return t`tomorrow`;
      if (count === -1) return t`yesterday`;
      return count < 0
        ? plural(n, { one: '# day ago', other: '# days ago' })
        : plural(n, { one: 'in # day', other: 'in # days' });
    }
    return count < 0
      ? plural(n, { one: '# week ago', other: '# weeks ago' })
      : plural(n, { one: 'in # week', other: 'in # weeks' });
  }
  return new Intl.RelativeTimeFormat(formatLocale(), {
    numeric: 'auto',
  }).format(count, unit);
}

export function airedLabel(item: BaseItemDto): string {
  const date = item.PremiereDate;
  if (!date) return '';
  if (!isUnaired(item)) return shortDate(date);
  const day = dayLabel(date);
  const until = untilLabel(date);
  return t`Airs ${day} · ${until}`;
}

/** Whole years from one date to another, or to today. */
export function yearsBetween(fromIso: string, toIso?: string | null): number {
  const from = new Date(fromIso);
  const to = toIso ? new Date(toIso) : new Date();
  let years = to.getFullYear() - from.getFullYear();
  if (
    to.getMonth() < from.getMonth() ||
    (to.getMonth() === from.getMonth() && to.getDate() < from.getDate())
  )
    years -= 1;
  return years;
}
