---
'@softistx/graxia-federation': minor
---

Bind a WebSocket subgraph token to its operation. `signSubgraphToken` takes `operation` with `ws: true` and `coverHeaders` and signs a v3 token that covers a digest of the operation; `operationDigest` computes it; `verifySubgraphToken` reads v3 and returns the digest. `subgraphAuth` opens the one operation the token was signed for, once per socket, and refuses another with `SUBGRAPH_TOKEN_INVALID`; the new `requireBoundSockets` option (default `false`, flipping in a later minor) refuses socket tokens that are not bound. Roll out in order: subgraphs on this version first, then enable `signing.bindSocketOperation` on the routers.

The refusal reasons of a token that cannot be read changed: a token has "4 to 7 segments", and its version is "not v1, v2 or v3".

Fixes #330
