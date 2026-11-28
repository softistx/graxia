---
'@softistx/graxia': patch
'@softistx/graxia-router': patch
---

fix(core): refuse `@defer`/`@stream` with `INCREMENTAL_NOT_SUPPORTED` before any resolver runs when the request cannot stream or `incremental` is false; a mutation is no longer executed, and the router no longer calls subgraphs, for a refused operation (graxia#327). The refusal now depends on the selected operation, not on the data: the rare cases where graphql would have answered one payload (a null parent, an empty list) are now refused too.
