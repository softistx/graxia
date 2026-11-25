---
'@softistx/graxia-federation': minor
---

`subgraphAuth` bounds the age of a signed server-sent-events subscription, with the same `maxConnectionAgeSeconds` as a WebSocket: past it the stream ends with a last `next` event whose error has the code `SUBGRAPH_TOKEN_EXPIRED`, then `complete`. An unsigned stream is not bounded.
