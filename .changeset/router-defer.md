---
'@softistx/graxia-router': minor
---

The router serves `@defer` and `@stream`: core's incremental executor runs over the stitched schema, in `multipart/mixed` and server-sent events. The initial payload leaves before a deferred entity fetch ends, and a client that leaves, or a `dispose()` past its drain, cancels the pending subgraph fetch. Fields of one subgraph fetch still arrive together, so the gain is across entity boundaries. A `@defer` on a type the router cannot refetch (a value type without `@key`) is delivered in the initial payload with its real values. `@stream` on a root field is refused with `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED` before any subgraph call. An operation with `@defer` is no longer refused as an unknown directive.
