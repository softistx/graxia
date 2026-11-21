---
'@softistx/graxia-federation': minor
---

`assertSigningKey`, exported from `@softistx/graxia-federation/token`, checks the key `signSubgraphToken` would sign with, without signing: a secret under 32 bytes or a `kid` that is not one line of 1 to 128 characters throws a `GraxiaConfigError`. Of a key set it checks `current`. A caller that signs later, such as the router, refuses a bad key when it starts.
