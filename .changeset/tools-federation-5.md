---
'@softistx/graxia-router': patch
---

Move `@graphql-tools/federation` to 5.0.0 (exact pin kept), which brings the new majors of the graphql-tools family (wrap 12, stitch 11, delegate 13, executor 4, utils 13).

A subgraph error forwarded through stitching 11 keeps the subgraph's raw error object as its cause; the router now drops that cause so a coded error is still exposed, not masked as `INTERNAL_SERVER_ERROR`.
