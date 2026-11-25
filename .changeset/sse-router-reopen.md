---
'@softistx/graxia-router': minor
---

The router reopens an `sse` subscription that its subgraph ended at its age limit (a last `next` event with the error code `SUBGRAPH_TOKEN_EXPIRED`, then `complete`), with a freshly signed request, as it does for a `ws` socket closed with `4403`. The coded error is not shown to the client; a plain `complete` is not reopened.
