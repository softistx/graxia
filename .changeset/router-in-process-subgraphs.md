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
for `subgraphAuth`; a key that cannot sign (a secret under 32 bytes) is a `GraxiaConfigError` thrown by
`createRouter`. A router created with `supergraph` behaves as before; an app in `subgraphs` then takes the
place of that subgraph's url. `@softistx/graxia-federation` is now a dependency.

Composition at start needs `@theguild/federation-composition`, now an optional peer of the router:
`bun add @theguild/federation-composition`. A router that is given its `supergraph` does not need it.

Changed message: `createRouter({})`, with neither option, now throws `createRouter needs the supergraph
option (the supergraph SDL, as a string) or the subgraphs option (the subgraphs to compose at start, by
name).` instead of `createRouter needs the supergraph option: the supergraph SDL, as a string.`, which is
still the message for a `supergraph` that is empty or not a string.
