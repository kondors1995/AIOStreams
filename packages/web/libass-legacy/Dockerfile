# Emscripten 4.0.23: the last with WASM_BIGINT=0 (Chromium 69 has no i64 imports).
FROM docker.io/emscripten/emsdk:4.0.23

# The base image has no autotools, which the library submodules of jassub need to build.
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake dos2unix git ragel patch libtool itstool pkg-config \
      python3 gettext autopoint automake autoconf m4 gperf \
    && rm -rf /var/lib/apt/lists/*

COPY build.sh pre-worker.js extern-pre.js /kit/

ENTRYPOINT ["bash", "/kit/build.sh"]
