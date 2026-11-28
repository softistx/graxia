# Roadmap

Where `@softistx/graxia-router` is going, as what you get. A direction, not a commitment.

## Now

## Next

- `signing.bindSocketOperation` defaults to `true`: a `ws` subscription token covers its operation. Subgraphs need a `@softistx/graxia-federation` with v3 tokens first.

## Later

- `@defer` and `@stream` inside a subgraph: a subgraph's own fields arrive together today, and `@stream` on a root field is refused by the router with `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED`.
- Reconnecting a subscription when its upstream drops (other than at the age limit of a socket or an event stream, which is reopened), with the events replayed from the last one seen: today the stream ends with `SUBGRAPH_UNAVAILABLE` and the client resubscribes.
- One upstream socket shared by several subscriptions to the same subgraph.

## Not planned

- Federation v1 supergraphs.
- A runtime other than Bun.

## Shipped

- **Signed headers** — the router signs a v2 token that covers the headers of each call, and of a WebSocket's upgrade request (`signing.version`, default 2), `signing.skipHeaders` leaves out the ones a proxy changes, and the 32-name cap is checked at start. See [router security](./guide/router-security.md#signed-calls-keys-and-signing).
- **Query-planner failures are masked and reported** — an error the planner itself raises (`Was not able to find any options for …`, `Failed to create a gateway request. …`) is the router-coded `SUBGRAPH_PLAN_FAILED` with a `fix`, also when it comes from an entity step. On a masked router the client reads `Unexpected error.` and `onUnexpected` gets a `PlanFailedError` (new export); the response stays `data: null`, without the internal `CRITICAL_ERROR` mark. See [errors and masking](./guide/errors.md#planner-failures).

- **A signed `sse` subscription is reopened at its subgraph's age limit** — a subgraph's `subgraphAuth` ends a
  signed event stream at `maxConnectionAgeSeconds` with a `SUBGRAPH_TOKEN_EXPIRED` error and a `complete`; the
  router signs a new token and reopens it, as for a `ws` socket closed with `4403`, and the client sees no end.

- **Router hardening** — a supergraph `url` is read over https outside localhost (`allowInsecure` opts out), its redirects too, and its body is capped (`maxBytes`, 10 MiB), with the supergraph documented as a trust root. A subgraph's response body is capped too (`maxResponseBytes`), in process and over HTTP. `router.dispose()` also disposes `routerMcp`. A `ws` subscription survives its subgraph's socket age limit: the router reopens the upstream with a new token on a `4403` (events published meanwhile are missed). See [federated subscriptions](./guide/federated-subscriptions.md).

- **Subgraph errors follow core's `maskErrors`** — the router exposes subgraph errors (`forwardSubgraphErrors`
  `'verbatim'`, the `SUBGRAPH_*` details, `explain`) only where core's `maskErrors` is `false`, whatever
  `NODE_ENV` says, so `graxia-router start` never exposes them unless the config says so. `graxia-router dev`
  unmasks by default. An explicit `forwardSubgraphErrors` still wins. See [errors and masking](./guide/errors.md).

- **0.1.0, the first release**
  - **A router over a supergraph** — `createRouter({ supergraph })` serves a Federation 2 supergraph as one
    API: queries and mutations resolved by calling the subgraphs over HTTP, the entities of a type fetched in
    one call, mutations in order. It is a graxia instance: limits, cost, CSRF, trusted documents, the
    introspection policy, plugins and telemetry apply at the router with `createGraxia`'s own options, and a
    plugin's required context is checked as `createGraxia` checks it. A subgraph that is down, slow or
    answers something else gives `SUBGRAPH_UNAVAILABLE`, `SUBGRAPH_TIMEOUT` or `SUBGRAPH_BAD_RESPONSE`.
  - **Subgraph errors masked** — on a masked router (unless `maskErrors` is `false`) a client reads only the errors a
    subgraph gave a code of its own, reduced to their message, path, code and fix. The three `SUBGRAPH_*`
    failures, and any error a subgraph returned without a code or with `INTERNAL_SERVER_ERROR`, are masked
    like any unexpected error and reported to `onUnexpected` as a `SubgraphError`, so an uncoded error of a
    subgraph that masks nothing does not cross the router (a coded error forwards its `message` and `fix` as
    the subgraph wrote them). `forwardSubgraphErrors: 'verbatim'` opts out. See
    [errors and masking](./guide/errors.md).
  - **Subgraphs in process, composed at start** — `subgraphs` takes apps of the router's process, urls or a
    mix. The router reads each SDL, composes the supergraph when it starts (`router.ready` rejects with the
    composition errors in a readable format) and calls an app through its `fetch`, without a socket: a whole
    federated API in one test process, or one deployed service. The host context an app needs is typed, and
    `keys` signs the router's calls for subgraphs that use `subgraphAuth`. See
    [in-process subgraphs](./guide/in-process-subgraphs.md).
  - **Checked against Hive's federation gateway audit** — each change runs The Guild's open test suite for
    federation gateways through the router. A field that cannot be planned gives `data: null` for the whole
    response, as the audit expects. The score is in the
    [README](../README.md#compatibility), the cases that do not pass in the
    [guide](./guide/router.md#compatibility).
  - **Router plugins** — `defineRouterPlugin` adds five phases to a graxia plugin: the supergraph about to
    be served, each step of an operation's plan, and each call to a subgraph before it is sent, after it
    answered and when it failed. A plugin changes the headers of a call, replaces what sends it, answers in
    its place, replaces a result, or sends a failed call again (a call is sent five times in all, so four retries at most). The phases share the
    per-request state of the core hooks, run in plugin order, and sit beside graxia and Envelop plugins. See
    [router plugins](./guide/router-plugins.md).
  - **Headers by allow-list, and signed calls a subgraph accepts once** — `propagate` names the client's
    request headers a subgraph receives and the response headers a client reads back, for all subgraphs or
    one: nothing crosses by default, `set-cookie` included, and hop-by-hop headers never do. Each call
    carries the router's own request id. With `keys`, each token has a nonce and a short life
    (`signing.ttlSeconds`), so subgraphs that keep a nonce cache accept the router and refuse a replayed or
    direct call; the key rotates with no refused request. Every router now needs the operation's state for each call, so a plugin that runs an operation with a context of its own fails, with or without router plugins. See [router security](./guide/router-security.md).

  - **The supergraph from a file or a url, reloaded without dropping requests** — `supergraph` takes the SDL,
    `{ file }` (watched) or `{ url }` (polled with `If-None-Match`). A new supergraph is built and made ready
    before it takes over: requests in flight finish on the schema they started on, a bad one is kept out and
    reported, and a WebSocket stays on the generation that upgraded it until the drain ends (`1001`).
    `router.reload()` and `router.supergraph` ask for or read it. See
    [supergraph and hot reload](./guide/supergraph-and-hot-reload.md).
  - **`@defer` and `@stream` across subgraphs** — core's incremental executor runs over the stitched schema, in
    `multipart/mixed` and server-sent events: the initial payload leaves before a deferred entity fetch ends,
    and a client that leaves cancels the pending subgraph fetch. See
    [`@defer` and `@stream`](./guide/router.md#defer-and-stream).

  - **Federated subscriptions** — a subscription reaches the subgraph that owns it over server-sent events
    (the default) or `graphql-transport-ws` (`subgraphs: { <name>: { subscriptions } }`), the fields of
    other subgraphs are resolved for each event, and a client that leaves, or `dispose`, closes the
    upstream. See [federated subscriptions](./guide/federated-subscriptions.md).
  - **A typed config and the `graxia-router` CLI** — `defineRouterConfig` types a `graxia-router.config.ts`
    and a schema checks it at start, every error naming the key path and a fix. `graxia-router start`
    serves it with `/healthz` and `/readyz` and drains on `SIGINT` and `SIGTERM`; `compose` prints or
    writes the supergraph and, with `--check <previous>`, exits 1 on a breaking change; `check` validates
    without serving. Exit codes: 0 ok, 1 a check or composition failure, 2 a usage or config error. See
    [the CLI](./guide/cli.md) and [the config](./guide/config.md).
  - **`graxia-router dev`** — runs the config's subgraph commands (output prefixed with the subgraph's name,
    killed on exit), composes, serves the router and composes again, debounced, when an SDL file changes.
    A composition error prints with its file, line and fix and goes out on a server-sent event stream that
    only `dev` serves; the last good supergraph keeps serving, and a fix is announced as recovered. The `dev`
    block of the config sets the SDL files, the watch paths, the debounce, the events path and the
    commands. See [dev](./guide/dev.md).

  - **A plan record, a plan cache and spans** — `planRecordOf(state)` gives a plugin the plan of an operation
    and the calls it made, `router.explain` returns the plan without calling a subgraph, and `planCache`
    keeps plans per supergraph (in memory, or shared through any core `KeyValueCache` such as
    `@softistx/graxia-redis`), warms the hottest documents after a start and a swap within a bound, and never
    serves a plan of a previous supergraph. With `@softistx/telemetry` the router emits `graphql.router.plan`
    and `graphql.subgraph.request` spans and sends `traceparent` to each subgraph. See
    [plan record, plan cache and spans](./guide/plan-cache.md).
  - **Explain over HTTP** — with the `explain` option on (and under `graxia-router dev`), a request with the header `x-graxia-explain: 1` gets `extensions.queryPlan`: the subgraph per field, the fetch order and the durations. Only with `maskErrors: false`, never without the header. GraphiQL shows it in its Explain tab. See [explain over HTTP](./guide/plan-cache.md#explain-over-http) and [dev](./guide/dev.md#graphiql-in-dev).
  - **MCP over the supergraph** — `routerMcp(router, options)` (subpath `@softistx/graxia-router/mcp`, optional peer `@softistx/graxia-mcp`) serves the supergraph to an AI agent: tool calls run through the router, the tools are rebuilt when the supergraph changes, each tool runs on the generation it was built for, a supergraph the persisted operations do not fit stops the previous tools and answers 503 (`MCP_SWAP_FAILED`), `router.dispose()` disposes of it, `@inaccessible` is never visible and `@tag` can drive `can`. See [MCP over the supergraph](./guide/mcp.md).
  - **Extra routes on `serve`** — `router.serve({ routes })` mounts more paths (`/mcp` from `routerMcp`) on the router's own port, beside `/graphql`, `/healthz` and `/readyz`, and keeps the `graphql-transport-ws` upgrade; a route on a path of the router is refused. `graxia-router dev` mounts its event stream the same way.
