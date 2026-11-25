---
'@softistx/graxia': minor
---

A plugin hook at a WebSocket's `connection_init`: `onConnect({ connectionParams, request, state, serverContext, refuse })` runs before the acknowledgement and before the `subscriptions.ws.onConnect` option. `refuse()` closes the socket with 4401 `Unauthorized` and ends the stage; an `exposedError` closes with 4403, any other error with 1011. It has no after-hook.
