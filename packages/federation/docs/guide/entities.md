# Entities

An entity is a type another subgraph can point at through a key. The router sends this subgraph the keys
it holds (the _representations_) in one `_entities` query, and expects the entities back in the same
order. `createSubgraphSchema` builds that field for you; you write one reference resolver per entity.

## Declare an entity

A type with a `@key` is an entity of the subgraph. Give it `__resolveReference` beside its field
resolvers:

```graphql
# products.graphql
extend schema
	@link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])

type Query {
	product(id: ID!): Product
}

type Product @key(fields: "id") {
	id: ID!
	name: String
}
```

```ts
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { Source } from 'graphql';

const schema = createSubgraphSchema<AppContext>()({
	typeDefs: new Source(
		await Bun.file('products.graphql').text(),
		'products.graphql',
	),
	resolvers: {
		Query: { product: (_parent, { id }, ctx) => ctx.products.byId(id) },
		Product: {
			// reference is { __typename: 'Product', id: '1' }
			__resolveReference: (reference, ctx) => ctx.products.byId(reference.id),
		},
	},
});
```

The schema gains `union _Entity = Product` and, on the query root,
`_entities(representations: [_Any!]!): [_Entity]!`. Neither is in `_service { sdl }`: a composer adds
them itself.

`__resolveReference(reference, ctx, info)` gets one representation, the context of the request and
graphql's `GraphQLResolveInfo` of the `_entities` field. It returns the entity (the parent value of the
type's field resolvers), `null` when there is none, or a promise of either.

## One call per type: `__resolveReferences`

A request often carries many representations of one type. `__resolveReferences` gets all of them in one
call, so one query to the database answers them:

```ts
const schema = createSubgraphSchema<AppContext>()({
	typeDefs,
	resolvers: {
		Product: {
			__resolveReferences: async (references, ctx) => {
				const rows = await ctx.products.byIds(references.map((r) => r.id));
				const byId = new Map(rows.map((row) => [row.id, row]));
				// one result per reference, in the order of the references
				return references.map((r) => byId.get(r.id) ?? null);
			},
		},
	},
});
```

- It is called once per type and per `_entities` field, whatever the position of that type's
  representations among the others. The answer of `_entities` keeps the order of the request.
- It returns an array with **one result per reference, in the same order**: an entity, `null`, or an
  `Error` for the items that failed (see below). An item may also be a promise of one of these; a
  promise that rejects fails its own item only.
- A type has `__resolveReference` or `__resolveReferences`, not both.

## Which types are entities

| in the SDL                                          | member of `_Entity` | needs a reference resolver |
| --------------------------------------------------- | ------------------- | -------------------------- |
| `type T @key(fields: "id")`                         | yes                 | yes                        |
| `type T @key(fields: "id", resolvable: false)` only | no                  | no (one is refused)        |
| `type T @key(fields: "id") @key(fields: "sku")`     | yes                 | yes, one for both keys     |
| `interface I @key(fields: "id")` (v2.3)             | its implementations | yes, on `I`                |
| `type I @key(fields: "id") @interfaceObject` (v2.3) | yes                 | yes                        |

A type with several keys gets representations of either shape; look at which fields the reference has.

An entity interface gets representations with `__typename: "I"`. Its reference resolver returns a value
of one of the implementing types; the type is found as for any interface field (`I.__resolveType`, or
the `__typename` of the value).

A `@key` imported under another name (`import: [{ name: "@key", as: "@primaryKey" }]`) or left
unimported (`@federation__key`) is read the same way.

## Null and errors, per item

Each representation has its own slot in the answer:

| the reference resolver...                               | the slot | the response `errors`                          |
| ------------------------------------------------------- | -------- | ---------------------------------------------- |
| returns `null` or `undefined`                           | `null`   | nothing                                        |
| throws, or its promise rejects (`__resolveReference`)   | `null`   | one error at `["_entities", index]`            |
| puts an `Error` in its array (`__resolveReferences`)    | `null`   | one error at `["_entities", index]`            |
| throws for the whole batch, or returns the wrong length | `null`   | one error per item of that type, at each index |

The other items are answered as usual. As everywhere in graxia, an error made with `exposedError`
reaches the client with its code; any other is masked as `Unexpected error.` and reported to
`onUnexpected`.

```ts
import { exposedError } from '@softistx/graxia';

Product: {
	__resolveReferences: (references, ctx) =>
		references.map((reference) =>
			ctx.viewer.canSee(reference.id)
				? ctx.products.get(reference.id)
				: exposedError('FORBIDDEN', 'You cannot see this product.'),
		),
},
```

A representation this subgraph cannot route, because its `__typename` is missing or is not an entity
here, is a `BAD_USER_INPUT` error at its index; the rest of the list is still resolved. A representation
that is not an object (`"Product"`, `[...]`) is refused when the `_Any` value is read, before any
resolver runs.

## What a reference resolver may return

Any object: a plain row, a frozen object, a class instance. It is never changed: the type of each
result is kept beside it, not written on it, so the same object can be returned from a cache. When one
object is returned for two entity types (a row that is both a `User` and an `Account`), the second type
gets `Object.create(row)`: it reads the same fields, and your field resolvers get that wrapper as their
parent rather than the row itself. A non-object (a string, a number) is an error for that item.

## The key is checked when the schema is built

`createSubgraphSchema` throws a `GraxiaConfigError`, with the position of the `@key`, when:

- an entity has no reference resolver;
- a reference resolver is given for a type that is not an entity here;
- a `@key` names a field its type does not have (through a nested selection too: `"organization { id }"`);
- the `fields` of a `@key` is not a selection of fields.

[Troubleshooting](../troubleshooting.md) lists each message.

## An extension of a type declared elsewhere

`extend type Product @key(fields: "id") { ... }` alone, with no `type Product` in the document, is
accepted: an empty `type Product` is added to the schema that is built. It is the usual way to write an
entity another subgraph owns. `_service { sdl }` still prints the extension as you wrote it. The same
holds for `extend interface`, `extend union`, `extend enum` and `extend input`; `extend scalar` needs
its `scalar`.

## The `_Any` scalar

`_Any` takes a representation as an object, given as a variable or inline in the query. To replace it,
give your own `GraphQLScalarType` under `_Any` in the resolvers.

## Types

`SubgraphResolvers<Ctx>` is the resolver map `createSubgraphSchema<Ctx>()` checks by default:
`createSchema`'s map plus the two reference resolvers, with `ctx` typed as `Ctx`, and `reference` and
`info` as `any`. `ReferenceResolver<Ctx>`, `ReferencesResolver<Ctx>` and `SubgraphTypeResolvers<Ctx>`
name its parts.

To get a `reference` typed from the `@key`, with graphql-codegen or with the `entity` helper, see
[Typed entities](./typed-entities.md).

## Differences from `@apollo/subgraph`

For a subgraph moved from Apollo's library:

- **A reference resolver is required** for each entity. Apollo's answers the representation itself when
  there is none; to keep that, write `__resolveReference: (reference) => reference`.
- **An entity interface needs its resolver on the interface**: `interface I @key(...)` takes
  `I.__resolveReference` (or `I.__resolveReferences`), beside those of its implementations.
- **Both resolvers on one type are refused.** Keep `__resolveReference` or `__resolveReferences`.
- **`_Entity` leaves out the types whose keys are all `resolvable: false`.** Apollo's lists them.
- **An unknown `__typename` fails its item, not the whole `_entities` field.**
- **A throw in `__resolveReference` fails its item**, also when the resolver is not `async`.
- **`__resolveReferences`** does not exist in Apollo's library.
