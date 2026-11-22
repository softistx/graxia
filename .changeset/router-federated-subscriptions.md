---
'@softistx/graxia-router': minor
---

Subscriptions go through the router. A subscription whose root field belongs to a subgraph is forwarded to it, over server-sent events (the default) or `graphql-transport-ws`, and the fields of other subgraphs are resolved for each event through the router's query executor. The client picks its transport as with any graxia server; the router picks the upstream per subgraph with `subgraphs: { <name>: { subscriptions: 'sse' | 'ws' } }`. A subgraph run in process is reached through its `fetch`, with no socket (`'ws'` there is a `GraxiaConfigError`).

- **No third-party client.** The SSE reader and the `graphql-transport-ws` client are in the package, the latter on Bun's `WebSocket`, one upstream per subscription.
- **Same auth as queries.** With `keys`, an SSE subscription carries `x-graxia-subgraph-token`; a WebSocket one carries the token in the `connection_init` payload, which is where `subgraphAuth` reads it.
- **Closing.** A client that leaves, `dispose`, or a hot reload at `drainMs` closes the upstream. A subgraph that ends without completing is `SUBGRAPH_UNAVAILABLE`; `timeoutMs` bounds the opening, not the life of the subscription.
- **Plugin phases.** `onSubgraphRequest` runs once when a subscription opens, `onSubgraphResponse` for each event, `onSubgraphError` on failure (a `retry()` is ignored). The `onSubgraphRequest` payload has a new `transport: 'http' | 'sse' | 'ws'`.
- `SUBSCRIPTION_NOT_SUPPORTED` is no longer the router's answer to a subscription.
