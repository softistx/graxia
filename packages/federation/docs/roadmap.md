# Roadmap

Where `@softistx/graxia-federation` is going, as what you get. A direction, not a commitment.

## Now

- **Subgraph schema** — `createSubgraphSchema` builds a federation v2 subgraph from SDL with its `@link`
  (v2.0 to v2.9, imports, `as:` renames), and serves `_service { sdl }`. `federationDirectives` gives the
  directives for a hand-built schema. See [the guide](./guide/subgraph.md). Not published yet.

- **Entities** — `_entities`, with `__resolveReference` per item or one batched `__resolveReferences` per
  type, the order of the request kept and errors per item. See [the guide](./guide/entities.md). Not published yet.

- **Typed references** — the `reference` of a reference resolver typed from the `@key` of its entity: from
  graphql-codegen's `federation: true` output, batched resolver included, or with the `entity` helper. A
  mistyped key field is a compile error. See [the guide](./guide/typed-entities.md). Not published yet.

- **Signed subgraph calls** — `subgraphAuth` refuses the requests the router did not sign: all of them, or
  only `_entities` and `_service` for a subgraph that is also a public API. Two keys for rotation, a clock
  skew, an optional nonce cache against replay, and a WebSocket form. `./token` signs and verifies for any
  other caller. See [the guide](./guide/securing-a-subgraph.md). Not published yet.

- **Checked against Apollo's subgraph compatibility suite** — every case of the suite passes on a fixture
  subgraph, on each change, except federated tracing (`ftv1`), which is not supported. See the
  [compatibility table](../README.md#compatibility). Not published yet.

- **Composition** — `composeSupergraph` (`./compose`) builds the supergraph from the SDL of the subgraphs,
  given as text or as files. When they do not fit, each error names the subgraph, the file, the line and
  the fix. See [the guide](./guide/composition.md). Not published yet.

- **Breaking-change check** — `checkSupergraph` (`./compose`) compares a new supergraph with the one it
  replaces, as a client sees them, and classes each change breaking, dangerous or safe, with a fix. A field
  hidden with `@inaccessible` counts as removed. See
  [the guide](./guide/composition.md#checking-for-breaking-changes). Not published yet.

## Next

- The first release, 0.1.0, with `@softistx/graxia-router`: the package is ready (no `private` flag, packed and installed in the artifact check), and goes out with the Version PR.

## Later

- Federation versions past v2.9, as the composer supports them.
- Federated tracing (`ftv1`): the subgraph's timings sent to the router that asks for them.

## Not planned

- Federation v1 schemas (no `@link`).

## Shipped

Ready for the first release; nothing is published yet.
