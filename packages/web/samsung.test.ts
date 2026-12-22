import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  listedAudio,
  mayFollow,
  unplayableOnSamsung,
} from './src/lib/playback/samsung.ts';

const source = (audio: (string | undefined)[], video = {}, aiostreams = {}) =>
  ({
    MediaStreams: [
      { Type: 'Video', Codec: 'hevc', ...video },
      ...audio.map((Codec, i) => ({ Type: 'Audio', Codec, Title: `${i}` })),
    ],
    aiostreams,
  }) as unknown as Parameters<typeof listedAudio>[0];
const verdict = (...args: Parameters<typeof source>) =>
  unplayableOnSamsung(source(...args), '5.5')?.label ?? null;

test('names the audio only when no track can play', () => {
  assert.equal(verdict(['dts']), 'DTS');
  assert.equal(verdict(['TRUEHD', 'dts']), 'TrueHD');
  assert.equal(verdict(['truehd', 'ac3']), null);
  assert.equal(verdict(['dts', undefined]), null);
  assert.equal(verdict([undefined]), null);
  assert.equal(verdict([]), null);
  assert.equal(verdict(['truehd'], {}, { audioTags: ['TrueHD', 'DD+'] }), null);
  assert.equal(verdict(['truehd'], {}, { audioTags: 'TrueHD' }), 'TrueHD');
});

test('names Dolby Vision from the file, or the release without it', () => {
  assert.equal(
    verdict(['aac'], { VideoRangeType: 'DOVIWithHDR10' }),
    'Dolby Vision'
  );
  assert.equal(
    verdict(['aac'], {}, { visualTags: ['HDR+DV'] }),
    'Dolby Vision'
  );
  assert.equal(
    verdict(['aac'], { VideoRangeType: 'HDR10' }, { visualTags: ['DV'] }),
    null
  );
});

test('names AV1 on TVs before Tizen 6 alone', () => {
  const av1 = source(['aac'], { Codec: 'av1' });
  assert.equal(unplayableOnSamsung(av1, '5.5')?.label, 'AV1');
  assert.equal(unplayableOnSamsung(av1, '6.5'), null);
  assert.equal(unplayableOnSamsung(av1, ''), null);
});

test("matches the player's audio to the server's, past what the player leaves out", () => {
  const titles = (audio: string[], count: number) =>
    listedAudio(source(audio), count).map((s) => s.Title);
  assert.deepEqual(titles(['aac', 'ac3'], 2), ['0', '1']);
  assert.deepEqual(titles(['truehd', 'ac3', 'dts', 'aac'], 2), ['1', '3']);
  assert.deepEqual(titles(['aac', 'ac3', 'eac3'], 2), []);
});

test('judges a listed version, which has no streams, by its tags', () => {
  const listed = (aiostreams: object, tizen = '5.5') =>
    unplayableOnSamsung({ aiostreams } as never, tizen)?.label ?? null;
  assert.equal(listed({ audioTags: ['DTS-HD MA'] }), 'DTS');
  assert.equal(listed({ audioTags: ['Atmos', 'TrueHD'] }), 'TrueHD');
  assert.equal(listed({ audioTags: ['Atmos', 'DD+', 'TrueHD'] }), null);
  assert.equal(listed({ audioTags: ['Atmos'] }), null);
  assert.equal(listed({ encode: 'AV1', audioTags: [] }), 'AV1');
  assert.equal(listed({}), null);
  // Tracks a server lists by language alone.
  assert.equal(
    verdict([undefined, undefined], {}, { audioTags: ['Atmos', 'TrueHD'] }),
    'TrueHD'
  );
  assert.equal(listed({ audioTags: ['DTS'] }, '3.0'), null);
  assert.equal(listed({ audioTags: ['DTS'] }, ''), null);
  assert.equal(listed({ encode: 'AV1' }, '3.0'), 'AV1');
});

test('is sure of the audio only for a file that was opened', () => {
  const sure = (audioTags: string[], mediaInfoQuality?: string) =>
    unplayableOnSamsung(
      source(['truehd'], {}, { audioTags, mediaInfoQuality }),
      '5.5'
    )?.sure;
  assert.equal(sure(['TrueHD']), false);
  assert.equal(sure(['TrueHD'], 'indexer'), false);
  assert.equal(sure(['TrueHD'], 'probe'), true);
  assert.equal(sure(['TrueHD', 'DD'], 'probe'), undefined);
  // Another Jellyfin server, whose tracks are the file's own.
  const jellyfin = { ...source(['dts']), aiostreams: undefined } as never;
  assert.equal(unplayableOnSamsung(jellyfin, '5.5')?.sure, true);
});

test('carries on only into a version no surer to fail than this one', () => {
  const sure = { label: 'TrueHD', sure: true };
  const unsure = { label: 'TrueHD', sure: false };
  assert.equal(mayFollow(null, unsure, true), true);
  assert.equal(mayFollow(sure, unsure, true), false);
  assert.equal(mayFollow(sure, null, false), false);
  assert.equal(mayFollow(unsure, unsure, true), true);
  assert.equal(mayFollow(unsure, null, true), false);
  assert.equal(mayFollow(unsure, null, false), true);
  assert.equal(mayFollow(sure, sure, true), true);
});
