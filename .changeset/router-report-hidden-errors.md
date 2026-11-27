---
'@softistx/graxia-router': patch
---

In production the router reports to `onUnexpected` every subgraph error it hides, not only those joined behind a hidden first error: the hidden errors joined behind a coded first error, and a hidden error that matches no field, are reported once the operation has run (their `info.requestId` is `undefined`). A plain-POST subscription is refused with a `fix` worded for the router (send it to the router with `Accept: text/event-stream` or over `graphql-transport-ws`), naming only the transports that are on; `subscriptions.refusalFix` still overrides it. Fixes #230.
