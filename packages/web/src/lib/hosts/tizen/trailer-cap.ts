/* eslint-disable lingui/no-unlocalized-strings -- HLS and AVPlay syntax */

/** The largest picture a trailer plays at: more costs a 2020 TV its start for nothing a trailer shows. */
export const MAX_TRAILER = { width: 1920, height: 1080 };

/**
 * The highest BANDWIDTH among a master playlist's variants that fit `max`, or
 * null when it lists none with a size (then nothing is capped).
 */
export function cappedBandwidth(
  master: string,
  max = MAX_TRAILER
): number | null {
  let best: number | null = null;
  for (const line of master.split('\n')) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const bandwidth = /[:,]BANDWIDTH=(\d+)/.exec(line);
    const size = /[:,]RESOLUTION=(\d+)x(\d+)/.exec(line);
    if (!bandwidth || !size) continue;
    if (+size[1] > max.width || +size[2] > max.height) continue;
    best = Math.max(best ?? 0, +bandwidth[1]);
  }
  return best;
}

/** AVPlay's ADAPTIVE_INFO: start high and stay at or under `cap` bits per second. */
export function trailerAdaptiveInfo(cap: number | null): string {
  const start = 'STARTBITRATE=HIGHEST|SKIPBITRATE=LOWEST';
  return cap ? `BITRATES=0~${cap}|${start}` : start;
}
