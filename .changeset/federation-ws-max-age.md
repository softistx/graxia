---
'@softistx/graxia-federation': minor
---

BREAKING (pre-1.0): `subgraphAuth` bounds the life of a WebSocket opened with a router token: the new option `maxConnectionAgeSeconds` (a whole number of seconds from 1 to 2 147 483; `maxTtlSeconds`, 300 by default) closes the socket with `4403` once it is that old, counted from its first operation. The token's own expiry only gates the acceptance of the connection: it does not shorten the socket, so a router that signs short tokens keeps its subscriptions until the age limit, and `@softistx/graxia-router` then reopens them with a new token. An operation sent past that moment is refused with `SUBGRAPH_TOKEN_EXPIRED`. Before, a socket outlived its token for ever, so a leaked token bought an endless socket; a client that keeps a socket open past the token's life now reconnects with a new token, or the subgraph raises the option. Needs `@softistx/graxia` 0.17.0 (`webSocketKey`). See the guide "Securing a subgraph", "WebSocket", and the troubleshooting entry "The connection outlived its subgraph token".

Migration: a client that keeps a socket open past `maxConnectionAgeSeconds` (300 s by default) must reconnect with a new token when it receives `4403` (`@softistx/graxia-router` does), or raise the option (and `maxTtlSeconds`).
