# @softistx/graxia-router

## 0.11.2

### Patch Changes

- c270c12: The optional peer `@theguild/federation-composition` also accepts `^0.30.0`.
- c270c12: Docs: the cause of the two `partial-union-complex` audit cases is known.
- Updated dependencies [c270c12]
  - @softistx/graxia-federation@0.7.2

## 0.11.1

### Patch Changes

- 31b4452: publish publicly on npmjs
- Updated dependencies [31b4452]
  - @softistx/graxia@0.20.2
  - @softistx/graxia-federation@0.7.1
  - @softistx/graxia-mcp@0.2.6

## 0.11.0

### Minor Changes

- 312d39d: Add `signing.bindSocketOperation` (default `false`, flipping in a later minor): the token of a `ws` subscription is a v3 token tied to the operation the router subscribes with, so a captured token cannot open another one. It needs `signing.version: 2` and subgraphs on a `@softistx/graxia-federation` that takes v3 tokens. Roll out in order: subgraphs first, then enable `signing.bindSocketOperation`.

  Fixes #330

### Patch Changes

- Updated dependencies [312d39d]
  - @softistx/graxia-federation@0.7.0

## 0.10.2

### Patch Changes

- 813b965: A subscription over `sse` or `ws` bounds each event and each message by the subgraph's `maxResponseBytes` (10 MiB by default), in bytes: an event without a blank line, a huge `data:` line or a large frame fails the subscription with `SUBGRAPH_BAD_RESPONSE` instead of growing in memory. A `ws` socket whose constructor throws now also aborts the `onSubgraphRequest` hooks' signal.
- a77e1df: `@stream` on a root field is refused with `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED` only when it is active in the selected operation. `@stream(if: false)`, an `if: $s` whose variable is false (given or by default), a field behind `@skip(if: true)` or `@include(if: false)`, and a stream in an operation that `operationName` does not select now answer normally. A root `@stream` inside an inline fragment or a named fragment on the root is refused too.

## 0.10.1

### Patch Changes

- 3d9f9db: `graxia-router dev` no longer waits for a subgraph that never answers when it stops: stopping cancels the SDL reads of a recomposition still running, instead of waiting for the subgraph's timeout (30 seconds by default).
- 1affdad: Docs: the MCP guide says the 503 after `dispose()` has no `data.code`, documents that the MCP `drainMs` and `reload.drainMs` are independent timers, and covers a router not made by `createRouter` (`ready`, `fetch` and `refresh()` reject with a `GraxiaConfigError`, and `metadata()` throws it); troubleshooting gains the matching note.

## 0.10.0

### Minor Changes

- 3195fbf: The config loader moves to a `@softistx/graxia-router/config` subpath, so the main entry no longer loads `zod`. Migration: import `parseRouterConfig` and `loadRouterConfig` from `@softistx/graxia-router/config` instead of `@softistx/graxia-router`. `defineRouterConfig` and the `RouterConfig` and `ServerConfig` types stay exported from the main entry (and from `./config`).

### Patch Changes

- 880179d: The plan cache's review follow-ups: the hot list written to the shared store skips documents longer than the length cap, as the one read from it does, and a plan the store answers after execution has started no longer changes the plan record or the `graxia.plan.cache` span attribute.
- c60874f: A `ws` subscription's buffer is bounded by bytes as well as by count: past 8 MiB (8388608 bytes) of results not yet read by the client, the subscription fails with `SUBGRAPH_UNAVAILABLE` ("more than 8388608 bytes ahead of its client"), as it does past 1000 results. The `signal` that `onSubgraphRequest` hooks receive for a subscription is now also aborted when the opening times out or the upstream closes, as on the HTTP path.

## 0.9.1

### Patch Changes

- c738334: fix(core): refuse `@defer`/`@stream` with `INCREMENTAL_NOT_SUPPORTED` before any resolver runs when the request cannot stream or `incremental` is false; a mutation is no longer executed, and the router no longer calls subgraphs, for a refused operation (graxia#327). The refusal now depends on the selected operation, not on the data: the rare cases where graphql would have answered one payload (a null parent, an empty list) are now refused too.
- Updated dependencies [c738334]
  - @softistx/graxia@0.20.1

## 0.9.0

### Minor Changes

- e9b7359: Sign the propagated headers in a v2 subgraph token. `signSubgraphToken` takes `coverHeaders` and `headers` and signs `v2.<kid>.<exp>[.<nonce>].<hdrs>.<sig>`; `verifySubgraphToken` reads v1 and v2 (`headers` option, `version` and `headers` in the verdict); `subgraphAuth` gets `signedHeaders` (headers a token must cover when the request carries them, a WebSocket's upgrade request included) and `minTokenVersion`. The router signs v2 by default, covering every header it sends (and a socket's upgrade headers), with `signing.skipHeaders` to leave out the ones a proxy changes; `createRouter` throws when a call would cover more than 32 headers.

  Rollout, in this order: upgrade the subgraphs to this release first (a subgraph on an older federation package refuses a v2 token); keep `signing: { version: 1 }` on the routers until every subgraph runs it; then upgrade the routers, and set `signedHeaders` plus `minTokenVersion: 2` on the subgraphs. A replay with a forged header is refused only once the subgraph sets `signedHeaders`.

### Patch Changes

- Updated dependencies [e9b7359]
  - @softistx/graxia-federation@0.6.0

## 0.8.0

### Minor Changes

- c9ffcf6: Add `checkGraxiaOptions` to `@softistx/graxia`: it runs the option checks of `createGraxia` without a schema and without calling any plugin `setup`. `createRouter` uses it, so a wrong forwarded option (`path`, `limits`, `plugins`, …) now throws a `GraxiaConfigError` from `createRouter` instead of rejecting `router.ready` when the supergraph is composed at start or read from a file or a url.

### Patch Changes

- Updated dependencies [c9ffcf6]
  - @softistx/graxia@0.20.0
  - @softistx/graxia-federation@0.5.2
  - @softistx/graxia-mcp@0.2.5

## 0.7.0

### Minor Changes

- 7afcd50: `router.serve({ routes })` mounts extra routes, such as `/mcp` from `routerMcp`, on the router's own port, next to `/graphql`, `/healthz` and `/readyz`, and keeps the `graphql-transport-ws` upgrade, so one port serves HTTP, SSE and WebSocket subscriptions plus MCP. `routes` is Bun's `routes` option. A route on a path of the router (its `path`, its health probes), or a wildcard or parameter route that covers one, is refused with a `GraxiaConfigError` naming it. The MCP guide's one-port snippet now uses it instead of `Bun.serve({ routes, fetch: router.fetch })`, which has no `websocket` handler and breaks subscriptions. New exported types: `RouterServeOptions` and `ServeRoutes`.

## 0.6.0

### Minor Changes

- 8b3a5c7: In production the router reports to `onUnexpected` every subgraph error it hides, not only those joined behind a hidden first error: the hidden errors joined behind a coded first error, and a hidden error that matches no field, are reported once the operation has run, with the request's id. The errors of a subscription's events and of `@defer` / `@stream` chunks after the first result are not watched (a hidden error a field carries is still reported). A plain-POST subscription is refused with a `fix` worded for the router (send it to the router with `Accept: text/event-stream` or over `graphql-transport-ws`), naming only the transports that are on; `subscriptions.refusalFix` overrides it, and `createRouter` accepts it (also in a config file). Fixes #230.

### Patch Changes

- e310f6b: Internal: `inProcessTransport` takes its response-size `limit` as a required argument, and the supergraph url reader's `readCapped` is renamed `readBodyCapped`.
- Updated dependencies [8b3a5c7]
  - @softistx/graxia@0.19.0
  - @softistx/graxia-federation@0.5.1
  - @softistx/graxia-mcp@0.2.4

## 0.5.0

### Minor Changes

- b775539: Mask the failures of the query planner, including the ones a delegation relocated to an entity step. An error the planner itself raised (`Was not able to find any options for …`, `Failed to create a gateway request. …`, marked `extensions.CRITICAL_ERROR`) is now the router-coded `SUBGRAPH_PLAN_FAILED`, with a `fix` (compose the supergraph again). On a masked router (the default) the client reads `Unexpected error.` with a correlation id, and the failure goes to `onUnexpected` as a `PlanFailedError` (new export, `code: 'SUBGRAPH_PLAN_FAILED'`, the planner's error in `cause`; branch on `error.code`); on an unmasked one it reads the message, `extensions.code` and `extensions.fix`. The response is still `data: null`. The `CRITICAL_ERROR` mark is no longer on the client's error: it is an internal detail, and `data: null` is the rule's whole effect. A subgraph's own error is not touched.

## 0.4.0

### Minor Changes

- a308579: Cap the size of a subgraph response body. A subgraph entry takes `maxResponseBytes` and the router takes `subgraphMaxResponseBytes` as the fallback (a whole number of bytes, 10 MiB by default, exported as `DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES`). The body is read as a stream, for HTTP and in-process subgraphs alike: a `Content-Length` over the cap fails at once, and a body that grows past it is cut and its reader cancelled. Both fail the call with `SUBGRAPH_BAD_RESPONSE`, whose message names the cap, whose `extensions.fix` says how to raise it, and which never echoes the body. A refused subscription and the SDL read at composition are capped too.

## 0.3.3

### Patch Changes

- Updated dependencies [1aaa625]
  - @softistx/graxia-federation@0.5.0

## 0.3.2

### Patch Changes

- Updated dependencies [6a8624c]
- Updated dependencies [fbd7ddf]
- Updated dependencies [151a84e]
- Updated dependencies [8e6fecf]
  - @softistx/graxia@0.18.0
  - @softistx/graxia-federation@0.4.0
  - @softistx/graxia-mcp@0.2.3

## 0.3.1

### Patch Changes

- 32aa81b: Move `@graphql-tools/federation` to 5.0.0 (exact pin kept), which brings the new majors of the graphql-tools family (wrap 12, stitch 11, delegate 13, executor 4, utils 13).

  A subgraph error forwarded through stitching 11 keeps the subgraph's raw error object as its cause; the router now drops that cause so a coded error is still exposed, not masked as `INTERNAL_SERVER_ERROR`.
- Updated dependencies [e8638db]
  - @softistx/graxia@0.17.2

## 0.3.0

### Minor Changes

- 73ae510: The router reopens an `sse` subscription that its subgraph ended at its age limit (a last `next` event with the error code `SUBGRAPH_TOKEN_EXPIRED`, then `complete`), with a freshly signed request, as it does for a `ws` socket closed with `4403`. The coded error is not shown to the client; a plain `complete` is not reopened.

### Patch Changes

- 57c882b: A teardown added to a router after it was disposed (`routerMcp` built on a disposed router) no longer loses its error: it is reported to `onUnexpected` (or logged outside production when none is set) as "could not stop what was built on it".
- Updated dependencies [73ae510]
  - @softistx/graxia-federation@0.3.0

## 0.2.1

### Patch Changes

- 4e3a589: `routerMcp`'s 503 body no longer carries the cause's message under `maskErrors` (the router default): the client reads a generic line with the typed `data.code` and `data.fix`, and the detail goes to `onError`, as before. An unmasked router (`maskErrors: false`, `graxia-router dev`) keeps the detailed message.

## 0.2.0

### Minor Changes

- aaf0347: BREAKING (pre-1.0): `supergraph: { url }` is read over https: a plain `http:` url is refused (a `GraxiaConfigError` naming the fix) unless its host is `localhost`, `127.0.0.1` or `::1`, or `allowInsecure: true` is set, and so is a redirect hop to plain http (refused before it is requested; at most 5 redirects are followed, and `headers` are sent only to the origin given). The body is read as a stream and capped by the new `maxBytes` option (10 MiB by default): a `Content-Length` over it fails early, a longer body is cancelled, and the router keeps serving the supergraph it has. The guide documents the supergraph as a trust root.

  Migration: serve the supergraph over https, or set `allowInsecure: true` for a plain-http source you trust (a `localhost` url needs nothing).
- aaf0347: BREAKING (pre-1.0): The error-exposure default follows core's `maskErrors`, no longer `NODE_ENV`. The router used to forward subgraph errors verbatim, show the `SUBGRAPH_*` details and answer `extensions.queryPlan` whenever `NODE_ENV` was not `production`; Bun does not set `NODE_ENV`, so a deployment that forgot it leaked subgraph internals while core masked its own. A router now masks them unless core's `maskErrors` is `false`, and `graxia-router start` exposes nothing unless its config says `maskErrors: false`. An explicit `forwardSubgraphErrors` still wins. `graxia-router dev` unmasks by default, so `explain` keeps working there.

  Migration: to get the old behaviour in development, set `maskErrors: false` (or `forwardSubgraphErrors: 'verbatim'` for the subgraph errors alone) in `createRouter` or in the config; `explain` needs `maskErrors: false`.
- aaf0347: A federated subscription over a `ws` upstream survives its subgraph's socket age limit: when the subgraph closes the socket with `4403` after acknowledging it (`maxConnectionAgeSeconds` of `subgraphAuth`), the router reopens the upstream with a freshly signed token (the `onSubgraphRequest` hooks run again), subscribes the same operation and the client stream goes on. Events the subgraph publishes between the close and the new acknowledgement are missed. It is bounded: a reopening refused before its acknowledgement, or a reopened socket closed again within 500 ms, ends the stream with the usual `SUBGRAPH_UNAVAILABLE`. A `4403` before the acknowledgement stays a refusal.

### Patch Changes

- aaf0347: `routerMcp` is disposed with its router: `router.dispose()` stops the MCP tools (the ones still draining included) before the router closes, so the example and the guide no longer dispose of `mcp` first. `mcp.dispose()` by hand stays safe, before or after the router's, and runs once.
- Updated dependencies [aaf0347]
- Updated dependencies [aaf0347]
  - @softistx/graxia@0.17.0
  - @softistx/graxia-federation@0.2.0
  - @softistx/graxia-mcp@0.2.2

## 0.1.0

### Minor Changes

- 5c87c6a: Adds `defineRouterConfig`, `loadRouterConfig` and `parseRouterConfig` (a zod-checked `graxia-router.config.ts`, errors naming the key path and a fix), the `graxia-router` bin (`start`, `compose [--out] [--check <previous>]`, `check`, exit codes 0, 1 and 2), and the `health` option that answers `/healthz` and `/readyz` in `router.serve` (on dispose the listener stays up for `health.drainDelayMs`, 1 s by default, while `/readyz` answers 503 `disposing`).
- 5c87c6a: `createRouter({ supergraph })` serves a Federation 2 supergraph as one API: the first working router. It takes the supergraph SDL (what `composeSupergraph` returns), builds the public API schema with `@graphql-tools/federation`, and returns a `Router`: a graxia instance (`fetch`, `execute`, `serve`, `upgrade`, `websocket`, `dispose`, `schema`, `limits`, `trustedDocuments`), so `createTestClient(router)` works too.
  - **Edge options.** `RouterOptions` is every option of `createGraxia` except `schema` and `internalPlugins`, passed to core unchanged: limits, cost, CSRF, trusted documents, the introspection policy, masking, plugins and telemetry apply once, at the router, before any subgraph is called. The options go through the check `createGraxia` runs: a plugin that needs a context key nobody provides is a type error, in the direct form and in the curried one, `createRouter<Host>()({ … })`.
  - **Subgraph calls.** Subgraphs are called over Bun's `fetch` with a JSON `POST`; the entities of one type go to their subgraph in one `_entities` call per step, mutation root fields run in order, no client header is forwarded, no redirect is followed, and a client that leaves aborts the calls in flight. `subgraphs: { <name>: { url, timeoutMs } }` overrides a subgraph's url or timeout and `subgraphTimeoutMs` sets the timeout of all (30 seconds by default, `DEFAULT_SUBGRAPH_TIMEOUT_MS`); a timeout is a whole number of milliseconds from 1 to 2147483647 (`MAX_SUBGRAPH_TIMEOUT_MS`).
  - **Failed calls.** A call that fails gives a `null` field and one error with a new code: `SUBGRAPH_UNAVAILABLE` (connection failed, or 502/503/504 without a GraphQL body), `SUBGRAPH_TIMEOUT`, `SUBGRAPH_BAD_RESPONSE` (a redirect, a body that is not JSON, a `data` that is neither an object nor `null`, or no `data` and no usable `errors`), each with `extensions.subgraph` and a `fix`.
  - **Masking in production.** With `NODE_ENV=production` the router masks by default (`forwardSubgraphErrors: 'coded'`). The three codes above are masked like any unexpected error. An error a subgraph returned reaches the client only when it carries an `extensions.code` other than `INTERNAL_SERVER_ERROR`, reduced to `message`, `path`, `extensions.code` and `extensions.fix`; every other returned error, and every other extension, is dropped and masked. Each masked error goes to `onUnexpected` as a `SubgraphError` (`code`, `subgraph`, `status`, `cause`). `forwardSubgraphErrors: 'verbatim'` forwards what the subgraphs return unchanged: only for subgraphs that all mask their own errors, since a message or an extension of an unmasked subgraph (a connection string, a stack) then reaches the client. Outside production the default is `'verbatim'`, with `extensions.subgraph` added.
  - **Refusals.** A supergraph or an option the router cannot use is a `GraxiaConfigError` at `createRouter`: a subgraph without a name or a url, two subgraphs with one name, a url that is not http(s) or carries a user name or a password, a timeout out of range, an unknown `forwardSubgraphErrors`.
- 5c87c6a: The router serves `@defer` and `@stream`: core's incremental executor runs over the stitched schema, in `multipart/mixed` and server-sent events. The initial payload leaves before a deferred entity fetch ends, and a client that leaves, or a `dispose()` past its drain, cancels the pending subgraph fetch. Fields of one subgraph fetch still arrive together, so the gain is across entity boundaries. A `@defer` on a type the router cannot refetch (a value type without `@key`) is delivered in the initial payload with its real values. `@stream` on a root field is refused with `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED` before any subgraph call. An operation with `@defer` is no longer refused as an unknown directive.
- 5c87c6a: `graxia-router dev` runs the config's subgraph commands (their output prefixed with the subgraph's name, killed on exit), composes, serves the router and composes again, debounced, when an SDL file changes. A composition error prints with its file, line and fix and goes out on a server-sent event stream (`/__graxia/dev/events`) that only `dev` serves; the last good supergraph keeps serving and a fix is announced as `recovered`. The config gains a `dev` block (`sdl`, `watch`, `debounceMs`, `events`, `commands`) and the `DevConfig` and `DevCommand` types.
- 5c87c6a: New `explain` option (and config key), off by default and on under `graxia-router dev`: a request with the header `x-graxia-explain: 1` gets `extensions.queryPlan` (the subgraph per field, the fetch order and the durations, from the plan record). It is never added with `NODE_ENV=production`, never without the header, and never to a streamed result. A failed call's `error` follows `forwardSubgraphErrors` (only its code when `coded`); the plan record's fetches gain an optional `errorCode`. Exports the `QueryPlan`, `PlanField` and `PlanCall` types and `EXPLAIN_HEADER`. `dev` also tells `graphiql()` to enable its Explain tab and error overlay.
- 5c87c6a: Subscriptions go through the router. A subscription whose root field belongs to a subgraph is forwarded to it, over server-sent events (the default) or `graphql-transport-ws`, and the fields of other subgraphs are resolved for each event through the router's query executor. The client picks its transport as with any graxia server; the router picks the upstream per subgraph with `subgraphs: { <name>: { subscriptions: 'sse' | 'ws' } }`. A subgraph run in process is reached through its `fetch`, with no socket (`'ws'` there is a `GraxiaConfigError`).
  - **No third-party client.** The SSE reader and the `graphql-transport-ws` client are in the package, the latter on Bun's `WebSocket`, one upstream per subscription.
  - **Same auth as queries.** With `keys`, an SSE subscription carries `x-graxia-subgraph-token`; a WebSocket one carries the token in the `connection_init` payload, which is where `subgraphAuth` reads it.
  - **Closing.** A client that leaves, `dispose`, or a hot reload at `drainMs` closes the upstream. A subgraph that ends without completing is `SUBGRAPH_UNAVAILABLE`; `timeoutMs` bounds the opening, not the life of the subscription.
  - **Plugin phases.** `onSubgraphRequest` runs once when a subscription opens, `onSubgraphResponse` for each event, `onSubgraphError` on failure (a `retry()` is ignored). The `onSubgraphRequest` payload has a new `transport: 'http' | 'sse' | 'ws'`.
  - `SUBSCRIPTION_NOT_SUPPORTED` is no longer the router's answer to a subscription.
- 5c87c6a: The supergraph can be read from a file or a url and reloaded without dropping a request. `supergraph` takes the SDL, `{ file, watch? }` (watched with a debounce) or `{ url, pollMs?, headers? }` (polled with `If-None-Match`, 10 s by default). A new supergraph is built and made ready as a whole generation before it takes over; requests in flight finish on the schema they started on, a bad supergraph is kept out and reported to `onUnexpected`, and a WebSocket stays on the generation that upgraded it until the drain ends, then closes with `1001`. New: `router.reload()` (returns `{ id, changed }`), `router.supergraph`, the `reload: { drainMs }` option (30 s by default) and the types `SupergraphSource`, `FileSupergraph`, `UrlSupergraph`, `ReloadOptions` and `ReloadResult`. `serve()` of the router follows the swaps.
- 5c87c6a: In-process subgraphs and composition at start. The `subgraphs` option of `createRouter` now takes the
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
- 5c87c6a: Add `routerMcp(router, options)` in the new `@softistx/graxia-router/mcp` subpath: an MCP server over the supergraph whose tool calls run through the router, rebuilt when the supergraph changes (each tool runs on the generation it was built for; a supergraph the persisted operations do not fit stops the previous tools, answers 503 with `MCP_SWAP_FAILED` and is reported), with `@inaccessible` never visible and `@tag` usable in `can` through `tags`. `@softistx/graxia-mcp` is an optional peer.
- 5c87c6a: Add the plan record, the plan cache and spans. `planRecordOf(state)` gives a router plugin the plan of an operation and the calls it made, `router.explain({ document, variables?, operationName? })` (or `router.explain(text)`) returns the plan without calling a subgraph, and `planCache: { store?, max?, ttlMs?, keyPrefix?, warmup? }` caches plans per supergraph (in memory by default, or in any `KeyValueCache` such as `redisCache`), re-plans the hottest documents after a start and a swap within a bound, and never serves a plan of a previous supergraph. With `@softistx/telemetry` installed the router emits `graphql.router.plan` and `graphql.subgraph.request` spans and sends `traceparent` to each subgraph.
- 5c87c6a: Router plugins. `defineRouterPlugin` builds a graxia plugin with the five phases of a router, and `createRouter` takes it in `plugins`, beside graxia plugins and Envelop plugins (`fromEnvelop`):
  - `onSupergraph`: the supergraph about to be served (`id`, `sdl`, `schema`, `subgraphs`, `previous`), awaited before any request. A hook that throws fails the start with a `GraxiaPluginError`.
  - `onPlan`: each step of an operation's plan, before its fetches: a root step per subgraph, an entity step per type other subgraphs complete. Synchronous; its after-hook receives the subgraphs fetched.
  - `onSubgraphRequest`: each call before it is sent. Change its `headers`, replace what sends it (`fetch`, `setFetch`), or answer in its place (`respond`). Its after-hook receives `{ result, error, retried }`.
  - `onSubgraphResponse`: the GraphQL response a subgraph gave, with its `status`, `headers` and `durationMs`; `setResult` replaces it.
  - `onSubgraphError`: a call that failed; `retry()` sends it again (a call is sent `MAX_SUBGRAPH_ATTEMPTS`, 5, times in all: four retries at most) and `setResult` answers in its place.

  The phases read and write the per-request state of the core hooks, and run in core's plugin order (`enforce`), after-hooks reversed. New exports: `defineRouterPlugin`, `MAX_SUBGRAPH_ATTEMPTS`, and the types `RouterPlugin`, `RouterPhase`, `SupergraphInfo`, `OnSupergraphPayload`, `OnPlanPayload`, `OnPlanDone`, `OnSubgraphRequestPayload`, `OnSubgraphRequestDone`, `OnSubgraphResponsePayload`, `OnSubgraphErrorPayload`, `SubgraphFetch`, `SubgraphFetchInit` and `SubgraphResult`.

  Changed: a plugin's `onDispose` now runs when the router is disposed of, after the requests in flight have drained and the router's own plugins were disposed of, and `setup` and `onDispose` run once in the life of the router. The timeout of a subgraph call starts when the call is sent. A router without a plugin that hooks a phase calls its subgraphs as before.
- 5c87c6a: Headers by allow-list and signed calls a subgraph accepts once.
  - `propagate: { headers, responseHeaders, perSubgraph }` names the client's request headers forwarded to subgraphs and the subgraphs' response headers sent back to the client, for every subgraph or one. Nothing crosses by default, `set-cookie` included; names are exact, without wildcards. Naming a hop-by-hop header, a header the router sets itself, `x-request-id` or `x-graxia-subgraph-token` is a `GraxiaConfigError` when the router is created, and so is a `perSubgraph` name the supergraph lacks.
  - Each call of an operation carries `x-request-id`, the router's id for the client's request. A client's own `x-request-id` is never forwarded.
  - With `keys`, each token has its own nonce, so a subgraph whose `subgraphAuth` has `nonces` accepts the router's calls, each once; a retried call is signed again. `signing: { ttlSeconds }` sets the life of a token (30 seconds by default).
  - The payload of `onSubgraphRequest` has `body`, the JSON text the call sends.

  New types: `PropagateOptions`, `PropagateSubgraph`, `SigningOptions`.

  Changed: a call to a subgraph now carries `x-request-id`. The token is set by a built-in that runs after the `onSubgraphRequest` hook of every plugin, so a hook still cannot read or replace it. Every router now reads the operation's state for each call: a plugin that runs an operation with a context of its own gets `A subgraph call was made without the context of its operation`, also on a router without router plugins.

### Patch Changes

- 5c87c6a: The shipped docs no longer link to the repository, which is private: a link across packages is the path `node_modules/@softistx/<pkg>/docs/...`, an issue is plain text such as "graxia#225", and the host example is inlined in core's HTTP guide. `CHANGELOG.md` now ships in each tarball, so the plugin reads it from `node_modules`.
- 5c87c6a: When an error of a response carries `extensions.CRITICAL_ERROR === true`, the router answers `data: null` for the whole response and keeps every error. The planner marks this way an operation it cannot answer at all: a field the supergraph gives no subgraph for, or a subgraph call left with nothing to select. The rule is part of the execution, so plugins' after-hooks read the nulled result, and it runs before masking: the planner's errors are `GraphQLError`s, which reach the client as they are, mark included, in production too; a marked error that is masked still gives `data: null`. With `forwardSubgraphErrors: 'coded'` (the production default) a subgraph's own mark is not forwarded, so a subgraph cannot null the router's response; with `'verbatim'` it is. The rule is a plugin of the router's own (`router:critical-error`), given to core as `internalPlugins`: it runs after every plugin of the host, is not listed in `setup({ plugins })` and reserves no name.
- 5c87c6a: The router is checked on every change against Hive's federation gateway audit (`@graphql-hive/federation-gateway-audit` 0.0.3, The Guild's open suite, not an official Apollo one): a router is built over each suite's supergraph and its answers are compared as the audit's own runner compares them. It passes 197 of the 199 cases of the 46 suites. The two it does not pass are listed with their reason: `partial-union-complex` (2 cases), where the field of a union member is returned below a shareable path and the audit expects `null` (graxia#222). The README has the compatibility table.
- 5c87c6a: Deep-review follow-ups for the first release.
  - `graxia-router --version` no longer drags the whole manifest into `dist/cli/bin.js`: the bin read `package.json` through a default JSON import, so the bundle held its dependency ranges and the repository url. It now imports only `version`.
  - The router warns once per supergraph (through `onUnexpected`, else `console.warn` outside production) when `@graphql-tools/stitch`'s `extensions.stitchingInfo` is missing or has another shape, since entity steps are then not reported to `onPlan`.
  - Docs: the troubleshooting page lists the `supergraph.url` scheme refusal and the `routerMcp` refusal of a router not made by `createRouter`; `cli.md` says `dev` listens on `127.0.0.1` unless `server.hostname` is set.
- 5c87c6a: Router review follow-ups.
  - `router.dispose()` called while the router is still composing its subgraphs gives up the pending SDL reads at once instead of waiting for them; `router.ready` rejects with `The router was disposed before it composed its subgraphs: create it again.`, nothing is reported to `onUnexpected`, requests answer `503` `SHUTTING_DOWN`, and `router.execute` rejects with a `GraxiaExecuteError`, `Server is shutting down.`
  - `onUnexpected` (when it is a function) is called once per failed subgraph call, not once per field the failure reached, and once for each hidden error of a subgraph response that joined several when the first of them is hidden; the rest is #230.
  - An unknown `forwardSubgraphErrors` value throws from `createRouter` with `subgraphs` too, instead of rejecting `router.ready`.
  - The body of a redirect answer from a subgraph is cancelled before the call is refused, so its connection is released.
  - The `timeout` refusal quotes a string value (`got "30"`), so it does not read as the number.
  - Docs: the troubleshooting pages list the plain-POST subscription refusal and the missing headings, and the errors guide says what `'coded'` shows outside production.
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
  - @softistx/graxia@0.16.0
  - @softistx/graxia-federation@0.1.0
  - @softistx/graxia-mcp@0.2.1
