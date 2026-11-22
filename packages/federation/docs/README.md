# @softistx/graxia-federation documentation

`@softistx/graxia-federation` turns a graxia schema into an Apollo Federation v2 subgraph, and composes subgraphs into a supergraph. The
[README](../README.md) has the quick start; these pages go deeper.

## Guides

| Page                                                  | Read it when                                                                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Subgraph schema](./guide/subgraph.md)                | You write a subgraph's SDL: the federation `@link`, versions, imports and renames, `_service { sdl }`, `@composeDirective`.                                          |
| [Entities](./guide/entities.md)                       | You resolve entities: `__resolveReference`, the batched `__resolveReferences`, `_entities`, null and errors per item.                                                |
| [Typed entities](./guide/typed-entities.md)           | You want references typed from the `@key`, with graphql-codegen (`SubgraphResolvers<Ctx, Resolvers>`) or the `entity` helper.                                        |
| [Securing a subgraph](./guide/securing-a-subgraph.md) | Only the router should call the subgraph: `subgraphAuth`, the router token (`./token`), key rotation, clock skew, replay and nonces, WebSocket.                      |
| [Composition](./guide/composition.md)                 | You build the supergraph: `composeSupergraph`, the optional composer peer, errors with the subgraph, file, line and fix, and `checkSupergraph` for breaking changes. |

## Help

| Page                                    | Read it when                                                 |
| --------------------------------------- | ------------------------------------------------------------ |
| [Troubleshooting](./troubleshooting.md) | You hit an error: every message, why it happens and the fix. |

## What is next

| Page                    | Read it when                                        |
| ----------------------- | --------------------------------------------------- |
| [Roadmap](./roadmap.md) | You want to know what you get now and what is next. |
