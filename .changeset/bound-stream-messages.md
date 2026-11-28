---
'@softistx/graxia-router': patch
---

A subscription over `sse` or `ws` bounds each event and each message by the subgraph's `maxResponseBytes` (10 MiB by default), in bytes: an event without a blank line, a huge `data:` line or a large frame fails the subscription with `SUBGRAPH_BAD_RESPONSE` instead of growing in memory. A `ws` socket whose constructor throws now also aborts the `onSubgraphRequest` hooks' signal.
