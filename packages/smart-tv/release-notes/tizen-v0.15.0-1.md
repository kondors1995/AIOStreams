Upstream 2026.12.09.1325-nightly (v2.39.0 code) merged onto the Tizen 5.5 fork, 58 upstream commits, no conflicts. Tested on a UE43TU8002KXXH (2020, Tizen 5.5).

## Install

`aiostreams-tizen-0.15.0-1.wgt` is **unsigned**: a Samsung TV in developer mode installs only an app signed with a Samsung certificate that lists that TV. Use Apps2Samsung (*Custom WGT File*) or Tizen Studio, as in [tizen-v0.7.0-1](https://github.com/kondors1995/AIOStreams/releases/tag/tizen-v0.7.0-1).

## Tested on the TV

- Cold trailer plays at 3.5 s, warm at 2.4 s.
- UI sweep of every main page: no exceptions or console errors.
- Playing an episode starts within about 15 s.

Not run this time: forced failover, and Skip (the recap had already passed).

Hero trailers autoplay with sound on a TV by default (upstream's choice): Settings > Browsing > Sound turns it off.
