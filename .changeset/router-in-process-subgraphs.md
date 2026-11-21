---
'@softistx/graxia-router': minor
---

In-process subgraphs and composition at start. The `subgraphs` option of `createRouter` now takes the
subgraphs themselves: apps of the router's process (a graxia instance, or `{ app, path, serverContext,
timeoutMs }`), urls (`{ url, sdl? }`), or a mix. Without `supergraph`, the router reads each SDL with
`{ _service { sdl } }`, composes the supergraph when it starts and calls an app through its `fetch`,
without a socket. `router.ready` resolves once the supergraph is served and rejects with the composition
errors in a readable format. `serverContext` is required, and typed, when the app's host context has
required keys (`InProcessSubgraph`, `SubgraphApp`). The new `keys` option signs every call to a subgraph
for `subgraphAuth`. A router created with `supergraph` behaves as before; an app in `subgraphs` then takes
the place of that subgraph's url. `@softistx/graxia-federation` is now a dependency.
