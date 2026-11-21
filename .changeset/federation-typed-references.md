---
'@softistx/graxia-federation': minor
---

Entity references are typed from `@key`. `SubgraphResolvers<Ctx, R>` takes the `Resolvers` type graphql-codegen generates with `federation: true`, where `__resolveReference` gets a reference typed from the keys of its entity, and adds the batched `__resolveReferences` with the same reference and result types. `createSubgraphSchema<Ctx, Resolvers>()` wraps its second generic that way, and refuses a map typed for another context than `Ctx`: through its field resolvers, as `createSchema` does, and through `__resolveReference` and `__resolveReferences`, which it checks itself. Without codegen, `entity<Ctx>()<Row, 'id' | ['sku', 'package']>({...})` types the reference of one entity from a row type and the names of its key fields: a key name the row does not have is a compile error. New types: `EntityResolvers`, `EntityKey`, `EntityReference`, `ReferenceResult`, `ReferencesContext`, `ReferenceContextCheck`.
