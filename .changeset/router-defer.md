---
'@softistx/graxia-router': minor
---

The router serves `@defer` and `@stream`: core's incremental executor runs over the stitched schema, in `multipart/mixed` and server-sent events. The initial payload leaves before a deferred entity fetch ends, and a client that leaves cancels the pending subgraph fetch. Fields of one subgraph fetch still arrive together, so the gain is across entity boundaries. An operation with `@defer` is no longer refused as an unknown directive.
