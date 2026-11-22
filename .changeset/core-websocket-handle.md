---
'@softistx/graxia': minor
---

A plugin can close the WebSocket its operation runs on: `state.get(webSocketKey)` in a hook of a socket operation (`onParams`, `onExecute`, ...) gives a `WebSocketHandle` with `close(code, reason)` and a `signal` that aborts when the socket closes, so a timer started for the socket can be cleared. It is `undefined` over HTTP and SSE. `webSocketKey` and the `WebSocketHandle` type are exported. See the WebSocket guide, "Closing a socket from a plugin".
