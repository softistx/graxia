---
'@softistx/graxia-router': minor
---

A federated subscription over a `ws` upstream survives its subgraph's socket age limit: when the subgraph closes the socket with `4403` after acknowledging it (`maxConnectionAgeSeconds` of `subgraphAuth`), the router reopens the upstream with a freshly signed token (the `onSubgraphRequest` hooks run again), subscribes the same operation and the client stream goes on. Events the subgraph publishes between the close and the new acknowledgement are missed. It is bounded: a reopening refused before its acknowledgement, or a reopened socket closed again within 500 ms, ends the stream with the usual `SUBGRAPH_UNAVAILABLE`. A `4403` before the acknowledgement stays a refusal.
