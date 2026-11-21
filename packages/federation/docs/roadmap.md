# Roadmap

Where `@softistx/graxia-federation` is going, as what you get. A direction, not a commitment.

## Now

- **Subgraph schema** — `createSubgraphSchema` builds a federation v2 subgraph from SDL with its `@link`
  (v2.0 to v2.9, imports, `as:` renames), and serves `_service { sdl }`. `federationDirectives` gives the
  directives for a hand-built schema. See [the guide](./guide/subgraph.md). Not published yet.

## Next

- **Entities** — `_entities`, with `__resolveReference` per item or one batched `__resolveReferences` per type, typed from the keys.
- **Signed subgraph calls** — a plugin that refuses requests the router did not sign.
- **Composition** — compose and check a supergraph from subgraph SDL, with file and line in the errors.
- First publish to npm, with `@softistx/graxia-router`.

## Later

- Federation versions past v2.9, as the composer supports them.

## Not planned

- Federation v1 schemas (no `@link`).

## Shipped

Nothing published yet.
