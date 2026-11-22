---
'@softistx/graxia-router': minor
---

Headers by allow-list and signed calls a subgraph accepts once.

- `propagate: { headers, responseHeaders, perSubgraph }` names the client's request headers forwarded to subgraphs and the subgraphs' response headers sent back to the client, for every subgraph or one. Nothing crosses by default, `set-cookie` included; names are exact, without wildcards. Naming a hop-by-hop header, a header the router sets itself, `x-request-id` or `x-graxia-subgraph-token` is a `GraxiaConfigError` when the router is created, and so is a `perSubgraph` name the supergraph lacks.
- Each call of an operation carries `x-request-id`, the router's id for the client's request. A client's own `x-request-id` is never forwarded.
- With `keys`, each token has its own nonce, so a subgraph whose `subgraphAuth` has `nonces` accepts the router's calls, each once; a retried call is signed again. `signing: { ttlSeconds }` sets the life of a token (30 seconds by default).
- The payload of `onSubgraphRequest` has `body`, the JSON text the call sends.

New types: `PropagateOptions`, `PropagateSubgraph`, `SigningOptions`.

Changed: a call to a subgraph now carries `x-request-id`. The token is set by a built-in that runs after the `onSubgraphRequest` hook of every plugin, so a hook still cannot read or replace it. Every router now reads the operation's state for each call: a plugin that runs an operation with a context of its own gets `A subgraph call was made without the context of its operation`, also on a router without router plugins.
