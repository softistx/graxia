---
'@softistx/graxia-router': patch
---

`graxia-router dev` no longer waits for a subgraph that never answers when it stops: stopping cancels the SDL reads of a recomposition still running, instead of waiting for the subgraph's timeout (30 seconds by default).
