---
'@softistx/graxia-router': minor
---

In production the router reports to `onUnexpected` every subgraph error it hides, not only those joined behind a hidden first error: the hidden errors joined behind a coded first error, and a hidden error that matches no field, are reported once the operation has run, with the request's id. The errors of a subscription's events and of `@defer` / `@stream` chunks after the first result are not watched (a hidden error a field carries is still reported). A plain-POST subscription is refused with a `fix` worded for the router (send it to the router with `Accept: text/event-stream` or over `graphql-transport-ws`), naming only the transports that are on; `subscriptions.refusalFix` overrides it, and `createRouter` accepts it (also in a config file). Fixes #230.
