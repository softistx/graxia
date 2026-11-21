# @softistx/graxia-federation documentation

`@softistx/graxia-federation` turns a graxia schema into an Apollo Federation v2 subgraph. The
[README](../README.md) has the quick start; these pages go deeper.

## Guides

- [Subgraph schema](./guide/subgraph.md): the federation `@link`, versions, imports and renames, `_service { sdl }`, `@composeDirective`.
- [Entities](./guide/entities.md): `__resolveReference`, the batched `__resolveReferences`, `_entities`, null and errors per item.
- [Typed entities](./guide/typed-entities.md): references typed from the `@key`, with graphql-codegen (`SubgraphResolvers<Ctx, Resolvers>`) or the `entity` helper.
- [Securing a subgraph](./guide/securing-a-subgraph.md): `subgraphAuth`, the router token (`./token`), key rotation, clock skew, replay and nonces, WebSocket.

## Help

- [Troubleshooting](./troubleshooting.md): every error message, why it happens and the fix.

## What is next

- [Roadmap](./roadmap.md): what you get now and what is next.
