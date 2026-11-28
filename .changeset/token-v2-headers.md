---
'@softistx/graxia-federation': minor
'@softistx/graxia-router': minor
---

Sign the propagated headers in a v2 subgraph token. `signSubgraphToken` takes `coverHeaders` and `headers` and signs `v2.<kid>.<exp>[.<nonce>].<hdrs>.<sig>`; `verifySubgraphToken` reads v1 and v2 (`headers` option, `version` and `headers` in the verdict); `subgraphAuth` gets `signedHeaders` (headers a token must cover when the request carries them, a WebSocket's upgrade request included) and `minTokenVersion`. The router signs v2 by default, covering every header it sends (and a socket's upgrade headers), with `signing.skipHeaders` to leave out the ones a proxy changes; `createRouter` throws when a call would cover more than 32 headers.

Rollout, in this order: upgrade the subgraphs to this release first (a subgraph on an older federation package refuses a v2 token); keep `signing: { version: 1 }` on the routers until every subgraph runs it; then upgrade the routers, and set `signedHeaders` plus `minTokenVersion: 2` on the subgraphs. A replay with a forged header is refused only once the subgraph sets `signedHeaders`.
