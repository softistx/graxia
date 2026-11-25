---
'@softistx/graxia-router': patch
---

A teardown added to a router after it was disposed (`routerMcp` built on a disposed router) no longer loses its error: it is reported to `onUnexpected` (or logged outside production when none is set) as "could not stop what was built on it".
