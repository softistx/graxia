---
'@softistx/graxia': minor
---

`withIncrementalDirectives(schema)` is exported: it returns a copy of a schema built outside `createSchema` (a stitched or federated one) that declares `@defer` and `@stream`, so graxia's incremental executor can serve it. A schema that already declares them is returned as is.
