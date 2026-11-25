---
'@softistx/graxia-federation': minor
---

`subgraphAuth` takes an `onRefused({ code, reason, request })` option, called for each refused call so an operator can log or count why. The `reason` is the verifier's, with control and non-ASCII characters escaped and cut at 200 characters, and is never sent to the caller. A callback that throws or rejects does not change the refusal.
