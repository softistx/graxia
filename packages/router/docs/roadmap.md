# Roadmap

Where `@softistx/graxia-router` is going, as what you get. A direction, not a commitment.

## Now

- **A router over a supergraph** — `createRouter({ supergraph })` serves a Federation 2 supergraph as one
  API: queries and mutations resolved by calling the subgraphs over HTTP, the entities of a type fetched in
  one call, mutations in order. It is a graxia instance: limits, cost, CSRF, trusted documents, the
  introspection policy, plugins and telemetry apply at the router with `createGraxia`'s own options, and a
  plugin's required context is checked as `createGraxia` checks it. A subgraph that is down, slow or
  answers something else gives `SUBGRAPH_UNAVAILABLE`, `SUBGRAPH_TIMEOUT` or `SUBGRAPH_BAD_RESPONSE`.
- **Subgraph errors masked in production** — with `NODE_ENV=production` a client reads only the errors a
  subgraph gave a code of its own, reduced to their message, path, code and fix. The three `SUBGRAPH_*`
  failures, and any error a subgraph returned without a code or with `INTERNAL_SERVER_ERROR`, are masked
  like any unexpected error and reported to `onUnexpected` as a `SubgraphError`, so a subgraph that masks
  nothing leaks nothing through the router. `forwardSubgraphErrors: 'verbatim'` opts out. See
  [errors and masking](./guide/errors.md).
- **Checked against Hive's federation gateway audit** — each change runs The Guild's open test suite for
  federation gateways through the router. A field that cannot be planned gives `data: null` for the whole
  response, as the audit expects. The score is in the
  [README](../README.md#compatibility), the cases that do not pass in the
  [guide](./guide/router.md#compatibility).

Not published yet.

## Next

- Subgraphs run in process, for tests and single-service deployments, and composition at start.
- Typed plugin phases around each subgraph call (retry, replace, observe).
- Headers passed to subgraphs by allow-list, and signed subgraph calls so subgraphs refuse direct traffic.
- The supergraph read from a file or a url, reloaded without dropping requests.
- `@defer` across subgraphs, and subscriptions over SSE and WebSocket.
- First publish to npm, with `@softistx/graxia-federation`.

## Later

- A query-plan view in GraphiQL.

## Not planned

- Federation v1 supergraphs.
- A runtime other than Bun.

## Shipped

Nothing published yet.
