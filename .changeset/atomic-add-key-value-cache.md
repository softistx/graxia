---
'@softistx/graxia': minor
'@softistx/graxia-redis': minor
'@softistx/graxia-federation': patch
---

`KeyValueCache` gains an optional atomic `add(key, value, { ttlMs })` (set if absent, true when stored), implemented by `createMemoryCache` (one synchronous step) and `redisCache` (`SET NX PX`). `subgraphAuth` spends a token's nonce with it, so two copies of one token arriving together can no longer both pass; a cache without `add` keeps the non-atomic read then write.
