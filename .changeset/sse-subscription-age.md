---
'@softistx/graxia-federation': minor
---

`subgraphAuth` bounds the age of a signed server-sent-events subscription: a subscription opened with a router token over `text/event-stream` ends with a final `complete` event `maxConnectionAgeSeconds` after it opens, the same option as the WebSocket's. An unsigned stream is not bounded.
