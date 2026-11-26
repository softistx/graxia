---
'@softistx/graxia-router': minor
---

Cap the size of a subgraph response body. A subgraph entry takes `maxResponseBytes` and the router takes `subgraphMaxResponseBytes` as the fallback (a whole number of bytes, 10 MiB by default, exported as `DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES`). The body is read as a stream, for HTTP and in-process subgraphs alike: a `Content-Length` over the cap fails at once, and a body that grows past it is cut and its reader cancelled. Both fail the call with `SUBGRAPH_BAD_RESPONSE`, whose message names the cap, whose `extensions.fix` says how to raise it, and which never echoes the body. A refused subscription and the SDL read at composition are capped too.
