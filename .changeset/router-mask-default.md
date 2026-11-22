---
'@softistx/graxia-router': minor
---

BREAKING (pre-1.0): The error-exposure default follows core's `maskErrors`, no longer `NODE_ENV`. The router used to forward subgraph errors verbatim, show the `SUBGRAPH_*` details and answer `extensions.queryPlan` whenever `NODE_ENV` was not `production`; Bun does not set `NODE_ENV`, so a deployment that forgot it leaked subgraph internals while core masked its own. A router now masks them unless core's `maskErrors` is `false`, and `graxia-router start` exposes nothing unless its config says `maskErrors: false`. An explicit `forwardSubgraphErrors` still wins. `graxia-router dev` unmasks by default, so `explain` keeps working there.

Migration: to get the old behaviour in development, set `maskErrors: false` (or `forwardSubgraphErrors: 'verbatim'` for the subgraph errors alone) in `createRouter` or in the config; `explain` needs `maskErrors: false`.
