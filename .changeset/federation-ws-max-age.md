---
'@softistx/graxia-federation': minor
---

`subgraphAuth` bounds the life of a WebSocket opened with a router token: the new option `maxConnectionAgeSeconds` (a whole number of seconds from 1 to 2 147 483; `maxTtlSeconds`, 300 by default) closes the socket with `4403` once it is that old, counted from its first operation, or once its token's expiry plus `skewSeconds` has passed, whichever comes first. An operation sent past that moment is refused with `SUBGRAPH_TOKEN_EXPIRED`. Before, a socket outlived its token for ever, so a leaked token bought an endless socket; a client that keeps a socket open past the token's life now reconnects with a new token, or the subgraph raises the option. Needs `@softistx/graxia` with `webSocketKey`. See the guide "Securing a subgraph", "WebSocket", and the troubleshooting entry "The connection outlived its subgraph token".
