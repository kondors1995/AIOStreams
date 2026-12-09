Same as tizen-v0.15.0-1 plus one change. Tested on a UE43TU8002KXXH (2020, Tizen 5.5).

## Install

`aiostreams-tizen-0.15.0-2.wgt` is **unsigned**: a Samsung TV in developer mode installs only an app signed with a Samsung certificate that lists that TV. Use Apps2Samsung (*Custom WGT File*) or Tizen Studio, as in [tizen-v0.7.0-1](https://github.com/kondors1995/AIOStreams/releases/tag/tizen-v0.7.0-1).

## Changed

- **The controls stay up while paused on a TV.** Upstream fades them out after a moment and shows a title screen; that is now a switch, Settings > Player > Controls > Pause screen, off by default on a TV. Turn it on for upstream's behaviour.
