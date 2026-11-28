---
'@softistx/graxia-federation': minor
'@softistx/graxia-router': minor
---

Sign the propagated headers in a v2 subgraph token. `signSubgraphToken` takes `coverHeaders` and `headers` and signs `v2.<kid>.<exp>[.<nonce>].<hdrs>.<sig>`; `verifySubgraphToken` reads v1 and v2 (`headers` option, `version` and `headers` in the verdict); `subgraphAuth` gets `signedHeaders` (headers a token must cover when the request carries them) and `minTokenVersion`. The router signs v2 by default, covering every header it sends (`signing.version: 1` keeps v1 for a rollout), so a captured call can no longer be replayed with forged `authorization` or `x-user-id`.
