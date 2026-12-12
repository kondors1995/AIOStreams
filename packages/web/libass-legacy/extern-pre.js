// Prepended to the glue, which runs in libass's worker through importScripts.
self.globalThis = self
// Chromium 69 workers have no `name`, which the glue reads.
if (self.name === undefined) self.name = ''
// The TV has no instantiateStreaming, and emscripten's loader calls nothing else.
WebAssembly.instantiateStreaming = function (source, imports) {
  return Promise.resolve(source)
    .then(function (response) { return response.arrayBuffer() })
    .then(function (bytes) { return WebAssembly.instantiate(bytes, imports) })
}
