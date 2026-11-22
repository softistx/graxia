---
'@softistx/graxia-router': minor
---

Add the plan record, the plan cache and spans. `planRecordOf(state)` gives a router plugin the plan of an operation and the calls it made, `router.explain({ document, variables?, operationName? })` (or `router.explain(text)`) returns the plan without calling a subgraph, and `planCache: { store?, max?, ttlMs?, keyPrefix?, warmup? }` caches plans per supergraph (in memory by default, or in any `KeyValueCache` such as `redisCache`), re-plans the hottest documents after a start and a swap within a bound, and never serves a plan of a previous supergraph. With `@softistx/telemetry` installed the router emits `graphql.router.plan` and `graphql.subgraph.request` spans and sends `traceparent` to each subgraph.
