---
'@softistx/graxia-router': minor
---

The supergraph can be read from a file or a url and reloaded without dropping a request. `supergraph` takes the SDL, `{ file, watch? }` (watched with a debounce) or `{ url, pollMs?, headers? }` (polled with `If-None-Match`, 10 s by default). A new supergraph is built and made ready as a whole generation before it takes over; requests in flight finish on the schema they started on, a bad supergraph is kept out and reported to `onUnexpected`, and a WebSocket stays on the generation that upgraded it until the drain ends, then closes with `1001`. New: `router.reload()` (returns `{ id, changed }`), `router.supergraph`, the `reload: { drainMs }` option (30 s by default) and the types `SupergraphSource`, `FileSupergraph`, `UrlSupergraph`, `ReloadOptions` and `ReloadResult`. `serve()` of the router follows the swaps.
