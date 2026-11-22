---
'@softistx/graxia-federation': patch
---

`subgraphAuth` checks `skewSeconds` and `maxTtlSeconds` through the token verifier's own `resolveWindow`, so the bounds and messages live in one place. The messages now end like the verifier's (`"skewSeconds" must be zero or a positive number of seconds, such as 5.`, `"maxTtlSeconds" must be a positive number of seconds, such as 300.`), still starting with `subgraphAuth:`; the troubleshooting page is headed by them.
