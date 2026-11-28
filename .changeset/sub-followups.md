---
'@softistx/graxia-router': patch
---

A `ws` subscription's buffer is bounded by bytes as well as by count: past 8 MiB (8388608 bytes) of results not yet read by the client, the subscription fails with `SUBGRAPH_UNAVAILABLE` ("more than 8388608 bytes ahead of its client"), as it does past 1000 results. The `signal` that `onSubgraphRequest` hooks receive for a subscription is now also aborted when the opening times out or the upstream closes, as on the HTTP path.
