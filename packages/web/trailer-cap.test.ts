import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cappedBandwidth,
  trailerAdaptiveInfo,
} from './src/lib/hosts/tizen/trailer-cap.ts';

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",URI="a.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS="avc1.4d401e,mp4a.40.2",RESOLUTION=640x360,AUDIO="a"
360.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4500000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080,AUDIO="a"
1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3800000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x800,AUDIO="a"
1080-scope.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=9800000,CODECS="vp09.00.50.08,mp4a.40.2",RESOLUTION=2560x1440,AUDIO="a"
1440.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=18000000,CODECS="vp09.00.51.08,mp4a.40.2",RESOLUTION=3840x2160,AUDIO="a"
2160.m3u8
`;

test('caps at the best variant no bigger than 1080p', () => {
  assert.equal(cappedBandwidth(MASTER), 4_500_000);
});

test('a scope 1080p (1920x800) counts as 1080p', () => {
  assert.equal(
    cappedBandwidth(MASTER.replace('BANDWIDTH=4500000', 'BANDWIDTH=100')),
    3_800_000
  );
});

test('no cap without sized variants, or with only bigger ones', () => {
  assert.equal(cappedBandwidth('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nx'), null);
  assert.equal(
    cappedBandwidth(MASTER, { width: 100, height: 100 }),
    null
  );
});

test("AVPlay's property", () => {
  assert.equal(
    trailerAdaptiveInfo(4_500_000),
    'BITRATES=0~4500000|STARTBITRATE=HIGHEST|SKIPBITRATE=LOWEST'
  );
  assert.equal(
    trailerAdaptiveInfo(null),
    'STARTBITRATE=HIGHEST|SKIPBITRATE=LOWEST'
  );
});
