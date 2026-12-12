#!/usr/bin/env bash
# @aiostreams/jassub as a single-thread build with a classic-worker loader and only WebAssembly that
# Chromium 69 takes, for 2020 Samsung TVs. extern-pre.js stands in for what else it lacks. From this folder:
#   docker build -t jassub-legacy . && docker run --rm -v "$PWD:/out" jassub-legacy
# Rebuild on every @aiostreams/jassub update, at the commit of the new release.
set -euo pipefail

JASSUB_REPO=https://github.com/AIOStreams/jassub.git
JASSUB_COMMIT=cf6bbbf # 0.1.3

WORK=/work/jassub
VARIANT=legacy-mvp
# The Makefile names its targets with absolute paths.
LIB="$WORK/dist/libraries/$VARIANT/lib"

git clone --quiet "$JASSUB_REPO" "$WORK"
cd "$WORK"
git checkout --quiet "$JASSUB_COMMIT"
git submodule update --init --recursive --quiet

# One thread: the threaded build crashes the TV's browser.
sed -i 's/--enable-pthreads/--disable-pthreads/g' functions.mk Makefile
sed -i 's|^export CFLAGS = .*|export CFLAGS = -O3 -flto -fno-rtti -fno-exceptions -fno-math-errno -ffast-math -mcpu=mvp -msign-ext|' Makefile
# The fork's own assumes threads.
cp /kit/pre-worker.js src/worker/pre-worker.js

make BUILD_VARIANT="$VARIANT" \
  "$LIB/libfribidi.a" "$LIB/libbrotlicommon.a" "$LIB/libbrotlidec.a" \
  "$LIB/libfreetype.a" "$LIB/libharfbuzz.a" "$LIB/libass.a"

mkdir -p src/wasm
em++ src/JASSUB.cpp \
  "$LIB/libfribidi.a" "$LIB/libbrotlicommon.a" "$LIB/libbrotlidec.a" \
  "$LIB/libfreetype.a" "$LIB/libharfbuzz.a" "$LIB/libass.a" \
  -s MALLOC=emmalloc \
  -s BINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=19306 \
  -s INVOKE_RUN=0 \
  -s DISABLE_EXCEPTION_CATCHING=1 \
  -s TEXTDECODER=1 \
  -s INITIAL_MEMORY=64MB \
  -s DYNAMIC_EXECUTION=0 \
  -s EMBIND_AOT=1 \
  -s MINIMAL_RUNTIME_STREAMING_WASM_INSTANTIATION=1 \
  -mcpu=mvp -msign-ext -flto -fno-exceptions -fno-math-errno -ffast-math -O3 \
  -s STACK_SIZE=256KB \
  -s POLYFILL=0 \
  -s FILESYSTEM=0 \
  -s AUTO_JS_LIBRARIES=0 \
  -s AUTO_NATIVE_LIBRARIES=0 \
  -s HTML5_SUPPORT_DEFERRING_USER_SENSITIVE_REQUESTS=0 \
  -s INCOMING_MODULE_JS_API="[]" \
  -s USE_SDL=0 \
  -s EXPORTED_RUNTIME_METHODS="[]" \
  -s MINIMAL_RUNTIME=1 \
  -s MAXIMUM_MEMORY=2GB \
  -s WASM=1 \
  -s WASM_BIGINT=0 \
  -s EXPORTED_FUNCTIONS="['_malloc']" \
  -s EXPORT_KEEPALIVE=1 \
  -s DISABLE_EXCEPTION_THROWING=1 \
  -s DEFAULT_LIBRARY_FUNCS_TO_INCLUDE='["$stringToNewUTF8"]' \
  -s MIN_CHROME_VERSION=74 \
  -s MIN_FIREFOX_VERSION=68 \
  -s MIN_SAFARI_VERSION=120200 \
  --pre-js src/worker/pre-worker.js \
  --extern-pre-js /kit/extern-pre.js \
  -s ENVIRONMENT=worker \
  -s EXIT_RUNTIME=0 \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=0 \
  -s EXPORT_NAME=JASSUBLegacy \
  -lembind \
  -o src/wasm/jassub-worker-legacy.js


# Chromium 69 parses no `?.`.
npm exec --yes esbuild@0.25.12 -- src/wasm/jassub-worker-legacy.js --target=chrome69 --outfile=/out/jassub-worker-legacy.js
cp src/wasm/jassub-worker-legacy.wasm /out/
