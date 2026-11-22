---
'@softistx/graxia-graphiql': minor
---

`graphiql()` gains `explain` and `devEvents`, both off by default. `explain: true` adds an Explain tab that sends `x-graxia-explain: 1` and shows the router's `extensions.queryPlan` (the subgraph per field, the fetch order and the durations). `devEvents: '/__graxia/dev/events'` shows composition errors from the dev event stream as a dismissable overlay that clears on recomposition. `graxia-router dev` turns both on. The content security policy is unchanged.
