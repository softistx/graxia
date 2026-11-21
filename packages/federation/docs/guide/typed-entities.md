# Typed entities

In the loose resolver map, the `reference` of `__resolveReference` is `any`. Two ways give it a type that
follows the `@key` of the entity, so a mistyped key field is a compile error:

- [graphql-codegen](#with-graphql-codegen) reads the `@key`s from your SDL and types the whole map;
- the [`entity` helper](#without-codegen-entity) types one entity from a row type and the names of its
  key fields, without a build step.

Both are types only. What the router sends is still decided by the `@key` in the SDL.

## With graphql-codegen

The `typescript-resolvers` plugin has a `federation` option. With it, the generated `Resolvers` type
gives each entity a `__resolveReference` whose reference is `__typename` plus the fields of its key.

```sh
bun add -d @graphql-codegen/cli @graphql-codegen/typescript @graphql-codegen/typescript-resolvers
```

```ts
// codegen.ts
import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
	schema: './products.graphql',
	generates: {
		'./src/generated.ts': {
			plugins: ['typescript', 'typescript-resolvers'],
			config: {
				federation: true,
				contextType: './context#AppContext',
				useTypeImports: true,
				// what the resolvers return for each type
				mappers: { Product: './models#ProductRow' },
			},
		},
	},
};
export default config;
```

The schema file keeps its `extend schema @link(...)`; codegen knows the federation directives.
`contextType` points at the context written once with `InferContext`, as in graxia's
[codegen guide](https://github.com/softistx/graxia/blob/develop/packages/core/docs/guide/codegen.md).

### `SubgraphResolvers<Ctx, Resolvers>`

Codegen types `__resolveReference` only. Give the generated `Resolvers` to `createSubgraphSchema` as its
second generic: it wraps it in `SubgraphResolvers<Ctx, R>`, which adds the batched `__resolveReferences`
to each entity, with the same reference and result types. Use `SubgraphResolvers<AppContext, Resolvers>`
yourself to type a map declared apart from the call:

```graphql
type Product @key(fields: "id") @key(fields: "sku package") {
	id: ID!
	sku: String!
	package: String!
	name: String!
}

type Review @key(fields: "id author { id }") {
	id: ID!
	body: String!
	author: User!
}
```

```ts
import {
	createSubgraphSchema,
	type SubgraphResolvers,
} from '@softistx/graxia-federation';
import type { AppContext } from './context';
import type { Resolvers } from './generated';

const resolvers: SubgraphResolvers<AppContext, Resolvers> = {
	Product: {
		// references: readonly ({ __typename: 'Product' } & ({ id: string } | { sku: string; package: string }))[]
		__resolveReferences: (references, ctx) =>
			ctx.products.byKeys(
				references.map((reference) =>
					'id' in reference
						? { id: reference.id }
						: { sku: reference.sku, package: reference.package },
				),
			),
	},
	Review: {
		// reference: { __typename: 'Review'; id: string; author: { id: string } }
		__resolveReference: (reference, ctx) =>
			ctx.reviews.byId(reference.id, reference.author.id),
	},
};

const schema = createSubgraphSchema<AppContext, Resolvers>()({
	typeDefs,
	resolvers,
});
```

What the types check:

| you write                                                | result                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `reference.idd`, or a field that is in no key            | compile error                                                |
| `reference.id` on an entity with two keys                | compile error until narrowed with `'id' in reference`        |
| a nested key, `reference.author.id`                      | typed                                                        |
| `__resolveReferences` returning something but an array   | compile error                                                |
| an item of the array                                     | the mapper's type, `null`, an `Error`, or a promise of these |
| `__resolveReferences` on a type without a resolvable key | compile error                                                |
| `ctx`                                                    | `AppContext` in every resolver, reference resolvers included |
| a map typed for another context than `Ctx`               | `createSubgraphSchema` refuses the `resolvers` option        |

- **`undefined` is not an item** of a typed batch: end with `?? null` (`byId.get(reference.id) ?? null`).
  The item type is the one codegen gives `__resolveReference`, which has `null` only.
- A map that is already a `SubgraphResolvers<AppContext, Resolvers>` may be given as the second generic
  too; wrapping twice changes nothing.
- An entity with several keys gets a union, one member per `@key`. A type whose keys are all
  `resolvable: false` gets no reference resolver.
- A reference resolver may return the reference itself, which is the usual way to write an entity
  another subgraph owns (`__resolveReference: (reference) => reference`). Give such a type a mapper
  holding its key, so the field resolvers you add get that shape as their parent.
- A field marked `@external` is in the reference only when a `@requires` asks for it; make it optional
  in the mapper.

The context is checked in two places, and both refuse the `resolvers` option with
`Property ''createSchema<Ctx>: these resolvers expect another context (see expected)'' is missing`:

- `createSchema`'s check reads the field resolvers of the map;
- `createSubgraphSchema` adds its own for `__resolveReference` and `__resolveReferences`, which that
  check skips. So a map with reference resolvers only, or a `SubgraphResolvers<Other, Resolvers>`
  wrapped for another context and given as the second generic, is refused as well.

A `SubgraphResolvers<Other, Resolvers>` value given to `createSubgraphSchema<AppContext, Resolvers>()`
is refused too, but with a plain assignability error (`Types of parameters 'ctx' and 'ctx' are
incompatible … Property '…' is missing in type 'AppContext'`), not with the `createSchema<Ctx>` property:
the call wraps `Resolvers` for `AppContext`, and the value does not fit that type.

A map typed for a supertype of `Ctx`, or with `any`, is accepted. Nothing is checked when
`createSubgraphSchema` is given no context (`createSubgraphSchema()`).

## Without codegen: `entity`

`entity<Ctx>()<Row, Key>(resolvers)` types the resolvers of one entity. `Row` is what the entity
resolves to; `Key` names the fields of its `@key`s, and must be fields of `Row`:

```ts
import { createSubgraphSchema, entity } from '@softistx/graxia-federation';

type ProductRow = { id: string; sku: string; package: string; name: string };

const schema = createSubgraphSchema<AppContext>()({
	typeDefs,
	resolvers: {
		Query: { product: (_parent, { id }, ctx) => ctx.products.byId(id) },
		// type Product @key(fields: "id")
		Product: entity<AppContext>()<ProductRow, 'id'>({
			// reference: { __typename: string; id: string }
			__resolveReference: (reference, ctx) => ctx.products.byId(reference.id),
			// a field resolver gets the row
			name: (product) => product.name.trim(),
		}),
	},
});
```

| the `@key`s in the SDL                           | `Key`                        | the reference                                    |
| ------------------------------------------------ | ---------------------------- | ------------------------------------------------ |
| `@key(fields: "id")`                             | `'id'`                       | `{ id }`                                         |
| `@key(fields: "sku package")`                    | `['sku', 'package']`         | `{ sku, package }`                               |
| `@key(fields: "id") @key(fields: "sku package")` | `'id' \| ['sku', 'package']` | `{ id }` or `{ sku, package }`: narrow with `in` |

Each reference also has `__typename: string`.

```ts
// type Product @key(fields: "id") @key(fields: "sku package")
Product: entity<AppContext>()<ProductRow, 'id' | ['sku', 'package']>({
	__resolveReferences: async (references, ctx) => {
		const rows = await ctx.products.byKeys(references);
		// one result per reference, in the same order
		return references.map(
			(reference) =>
				rows.find((row) =>
					'id' in reference
						? row.id === reference.id
						: row.sku === reference.sku && row.package === reference.package,
				) ?? null,
		);
	},
}),
```

What it checks:

- a key name `Row` does not have (`entity<AppContext>()<ProductRow, 'idd'>`) is a compile error;
- an entity needs `__resolveReference` or `__resolveReferences`, and takes one of them, not both;
- a key is a field or a tuple of at least one field;
- `__resolveReference` returns a `Row`, `null` or `undefined` (or a promise); each item of
  `__resolveReferences` is one of these, an `Error`, or a promise of one;
- `ctx` is `Ctx` in the reference resolver and in the field resolvers.

What it does not do:

- **It does not read the SDL.** `Key` is written by hand; keep it like the `@key`. A `@key` whose field
  is missing from the type is still refused when the schema is built, and a key that `Key` forgets is
  only a field you cannot read without a compile error.
- **A nested key** (`@key(fields: "id organization { id }")`) is typed one level deep: `Key` is
  `['id', 'organization']`, and `reference.organization` has the type of `Row['organization']`, not
  only its key fields. Use codegen for an exact type.

`entity` returns the object it is given, typed as the loose map's entry, so typed and untyped entities
sit in one `resolvers` map.

## The types

| type                             | what it is                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| `SubgraphResolvers<Ctx>`         | the loose map: `any` references                                                                  |
| `SubgraphResolvers<Ctx, R>`      | a generated or hand-typed map `R`, plus `__resolveReferences` where `R` has `__resolveReference` |
| `EntityResolvers<Ctx, Row, Key>` | what `entity` takes                                                                              |
| `EntityKey<Row>`                 | a field of `Row`, or a tuple of fields                                                           |
| `EntityReference<Row, Key>`      | `{ __typename: string }` and the key fields of `Row`                                             |
| `ReferenceResult<Result>`        | one item of a batch: `Result`, an `Error`, or a promise of either                                |

`SubgraphResolvers<Ctx, R>` works on any typed map, not only codegen's: for each type of `R` with a
`__resolveReference(reference, ctx, info)`, the batched resolver takes `readonly` references of the same
type and returns one `ReferenceResult` of the same result per reference.
