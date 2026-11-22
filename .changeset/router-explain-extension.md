---
'@softistx/graxia-router': minor
---

New `explain` option (and config key), off by default and on under `graxia-router dev`: a request with the header `x-graxia-explain: 1` gets `extensions.queryPlan` (the subgraph per field, the fetch order and the durations, from the plan record). It is never added with `NODE_ENV=production`, never without the header, and never to a streamed result. Exports the `QueryPlan`, `PlanField` and `PlanCall` types and `EXPLAIN_HEADER`. `dev` also tells `graphiql()` to enable its Explain tab and error overlay.
