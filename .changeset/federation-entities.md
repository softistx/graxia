---
'@softistx/graxia-federation': minor
---

`createSubgraphSchema` resolves entities. A type with a resolvable `@key` joins `union _Entity`, and the query root gains `_entities(representations: [_Any!]!): [_Entity]!`. Each entity takes `__resolveReference(reference, ctx, info)`, called per representation, or `__resolveReferences(references, ctx, info)`, called once per type with every representation of the request. The answer keeps the order of the request; a `null` or an error stays on its own item. An entity without a reference resolver, or a `@key` naming a field its type does not have, is a `GraxiaConfigError` with `file:line:column` when the schema is built. An `extend type X` whose type the document does not declare is accepted.
