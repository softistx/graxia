---
'@softistx/graxia-router': minor
---

Router plugins. `defineRouterPlugin` builds a graxia plugin with the five phases of a router, and `createRouter` takes it in `plugins`, beside graxia plugins and Envelop plugins (`fromEnvelop`):

- `onSupergraph`: the supergraph about to be served (`id`, `sdl`, `schema`, `subgraphs`, `previous`), awaited before any request. A hook that throws fails the start with a `GraxiaPluginError`.
- `onPlan`: each step of an operation's plan, before its fetches: a root step per subgraph, an entity step per type other subgraphs complete. Synchronous; its after-hook receives the subgraphs fetched.
- `onSubgraphRequest`: each call before it is sent. Change its `headers`, replace what sends it (`fetch`, `setFetch`), or answer in its place (`respond`). Its after-hook receives `{ result, error, retried }`.
- `onSubgraphResponse`: the GraphQL response a subgraph gave, with its `status`, `headers` and `durationMs`; `setResult` replaces it.
- `onSubgraphError`: a call that failed; `retry()` sends it again (a call is sent `MAX_SUBGRAPH_ATTEMPTS`, 5, times in all: four retries at most) and `setResult` answers in its place.

The phases read and write the per-request state of the core hooks, and run in core's plugin order (`enforce`), after-hooks reversed. New exports: `defineRouterPlugin`, `MAX_SUBGRAPH_ATTEMPTS`, and the types `RouterPlugin`, `RouterPhase`, `SupergraphInfo`, `OnSupergraphPayload`, `OnPlanPayload`, `OnPlanDone`, `OnSubgraphRequestPayload`, `OnSubgraphRequestDone`, `OnSubgraphResponsePayload`, `OnSubgraphErrorPayload`, `SubgraphFetch`, `SubgraphFetchInit` and `SubgraphResult`.

Changed: a plugin's `onDispose` now runs when the router is disposed of, after the requests in flight have drained and the router's own plugins were disposed of, and `setup` and `onDispose` run once in the life of the router. The timeout of a subgraph call starts when the call is sent. A router without a plugin that hooks a phase calls its subgraphs as before.
