---
'@softistx/graxia-router': minor
---

Cap the size of a subgraph response body. A subgraph entry takes `maxResponseBytes` (a whole number of bytes, 10 MiB by default, exported as `DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES`). The body is read as a stream: a `Content-Length` over the cap fails at once, and a body that grows past it is cut and its reader cancelled. Both fail the call with `SUBGRAPH_BAD_RESPONSE`, whose message names the cap and never echoes the body. A refused subscription and the SDL read at composition are capped too.
