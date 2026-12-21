import { currentHost } from '@/lib/hosts';
import type { SourceInfo } from '@/lib/jellyfin/types';
import { unplayableOnSamsung } from './samsung';
import { transcodes } from './transcoding';

/** Each version's verdict, as lists and their rows ask on every render. */
const verdicts = new WeakMap<SourceInfo, string | null>();

/** What this TV can't decode in `source`, as a label. Only Samsung's are known; other apps' players decode it all. */
export function unsupportedOnTv(source: SourceInfo): string | null {
  const host = currentHost();
  // What the server converts plays, whatever the file holds.
  if (host.name !== 'tizen' || transcodes(source)) return null;
  let verdict = verdicts.get(source);
  if (verdict === undefined) {
    verdict = unplayableOnSamsung(source, host.system?.().version ?? '');
    verdicts.set(source, verdict);
  }
  return verdict;
}
