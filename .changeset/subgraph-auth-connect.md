---
'@softistx/graxia-federation': minor
---

`subgraphAuth` checks a WebSocket's token at `connection_init`, through the `onConnect` plugin hook of `@softistx/graxia` 0.18: a wrong token, or none under `protect: 'all'`, closes the socket with 4401 before the acknowledgement, instead of refusing each operation. The verification is the same (signature, name, key, expiry with the skew, nonce spent once) and is kept for the connection, so the first operation does not spend the nonce again. `onRefused` is called once for a socket refused at `connection_init`, with the reason escaped. Under `protect: 'federation'` a socket with no token still opens and only its federation fields are refused. The socket's age clock now starts at `connection_init` (it started at the first operation), so an idle socket cannot outlive its token. Needs `@softistx/graxia` 0.18.0 or later.
