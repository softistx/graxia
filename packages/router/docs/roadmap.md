# Roadmap

Where `@softistx/graxia-router` is going, as what you get. A direction, not a commitment.

## Now

- **A router over a supergraph** — `createRouter({ supergraph })` serves a Federation 2 supergraph as one
  API: queries and mutations resolved by calling the subgraphs over HTTP, the entities of a type fetched in
  one call, mutations in order. It is a graxia instance: limits, cost, CSRF, trusted documents, the
  introspection policy, masking, plugins and telemetry apply at the router with `createGraxia`'s own
  options. A subgraph that is down, slow or answers something else gives `SUBGRAPH_UNAVAILABLE`,
  `SUBGRAPH_TIMEOUT` or `SUBGRAPH_BAD_RESPONSE`, masked in production. See [the guide](./guide/router.md).
  Not published yet.

## Next

- Checked against the federation gateway audit on each change.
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
