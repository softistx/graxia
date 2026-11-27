---
'@softistx/graxia-router': patch
---

Internal: `inProcessTransport` takes its response-size `limit` as a required argument, and the supergraph url reader's `readCapped` is renamed `readBodyCapped`.
