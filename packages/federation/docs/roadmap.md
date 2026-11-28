# Roadmap

Where `@softistx/graxia-federation` is going, as what you get. A direction, not a commitment.

## Now

Nothing is in progress.

## Next

- `subgraphAuth({ requireBoundSockets })` defaults to `true`: a WebSocket token that is not tied to its operation is refused.

## Not planned

- Federation v1 schemas (no `@link`).

## Shipped

- **A WebSocket token bound to its operation (token v3)** — `signSubgraphToken` takes `operation` with `ws: true` and `coverHeaders`, `operationDigest` computes the digest, and `subgraphAuth` opens that one operation, once per socket; `requireBoundSockets` refuses sockets that are not bound. See [the guide](./guide/securing-a-subgraph.md#a-socket-token-bound-to-its-operation-v3).
- **Signed headers (token v2)** — `signSubgraphToken` takes `headers` and `coverHeaders`, `verifySubgraphToken` reads v1 and v2, and `subgraphAuth` takes `signedHeaders` and `minTokenVersion`, for HTTP and for a WebSocket's upgrade headers. See [the guide](./guide/securing-a-subgraph.md#signed-headers-v2).
- **0.1.0, the first release**
  - **Subgraph schema** — `createSubgraphSchema` builds a federation v2 subgraph from SDL with its `@link`
    (v2.0 to v2.9, imports, `as:` renames), and serves `_service { sdl }`. `federationDirectives` gives the
    directives for a hand-built schema. See [the guide](./guide/subgraph.md). - **Entities** — `_entities`, with `__resolveReference` per item or one batched `__resolveReferences` per
    type, the order of the request kept and errors per item. See [the guide](./guide/entities.md). - **Typed references** — the `reference` of a reference resolver typed from the `@key` of its entity: from
    graphql-codegen's `federation: true` output, batched resolver included, or with the `entity` helper. A
    mistyped key field is a compile error. See [the guide](./guide/typed-entities.md). - **Signed subgraph calls** — `subgraphAuth` refuses the requests the router did not sign: all of them, or
    only `_entities` and `_service` for a subgraph that is also a public API. Two keys for rotation, a clock
    skew, an optional nonce cache against replay, a WebSocket form. A socket that outlives its token closes with `4403` (`maxConnectionAgeSeconds`); a signed event stream ends at the same age with a `SUBGRAPH_TOKEN_EXPIRED` error and a `complete`. The router reopens both. `./token` signs and verifies for any
    other caller. See [the guide](./guide/securing-a-subgraph.md). - **Checked against Apollo's subgraph compatibility suite** — every case of the suite passes on a fixture
    subgraph, on each change, except federated tracing (`ftv1`), which is not supported. See the
    [compatibility table](../README.md#compatibility). - **Composition** — `composeSupergraph` (`./compose`) builds the supergraph from the SDL of the subgraphs,
    given as text or as files. When they do not fit, each error names the subgraph, the file, the line and
    the fix. See [the guide](./guide/composition.md). - **Breaking-change check** — `checkSupergraph` (`./compose`) compares a new supergraph with the one it
    replaces, as a client sees them, and classes each change breaking, dangerous or safe, with a fix. A field
    hidden with `@inaccessible` counts as removed. See
    [the guide](./guide/composition.md#checking-for-breaking-changes). ## Later

  - Federation versions past v2.9, as the composer supports them.
  - Federated tracing (`ftv1`): the subgraph's timings sent to the router that asks for them.
