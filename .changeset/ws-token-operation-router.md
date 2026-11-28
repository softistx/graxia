---
'@softistx/graxia-router': minor
---

Add `signing.bindSocketOperation` (default `false`, flipping in a later minor): the token of a `ws` subscription is a v3 token tied to the operation the router subscribes with, so a captured token cannot open another one. It needs `signing.version: 2` and subgraphs on a `@softistx/graxia-federation` that takes v3 tokens. Roll out in order: subgraphs first, then enable `signing.bindSocketOperation`.

Fixes #330
