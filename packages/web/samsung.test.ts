import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  listedAudio,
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
  unplayableOnSamsung(source(...args), '5.5');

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
  assert.equal(unplayableOnSamsung(av1, '5.5'), 'AV1');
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
    unplayableOnSamsung({ aiostreams } as never, tizen);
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
});
