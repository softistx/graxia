# Troubleshooting

The errors a consumer can hit, headed by the message as it appears. Unless an entry says otherwise, they
are `GraxiaConfigError`s thrown by `createSubgraphSchema` when the schema is built; a message about the SDL starts with `file:line:column`
(see [Errors](./guide/subgraph.md#errors)).

## The type definitions have no federation @link

The SDL has no `@link` to `https://specs.apollo.dev/federation/v2.x`. Federation v1 schemas, which apply
`@key` without a link, are not supported. Add the link with the directives you use:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
```

## Unknown federation version "v2.x" in @link

The url names a version this package does not define, or does not end with the version (a trailing
slash, a missing `/v2.x`). It knows `v2.0` to `v2.9`; link one of them, or upgrade the package when it
gains the version you need.

## A subgraph links the federation specification once

Two `@link`s name the federation specification (often one per file). Keep one and merge the imports:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
```

## "@interfaceObject" needs federation v2.3 or later, and this @link asks for v2.0

An import (or, worded `@name needs federation ...`, an applied directive) arrived in a later version
than the one in the url. Raise the version:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.3"
		import: ["@key", "@interfaceObject"]
	)
```

## "key" is not part of federation v2.x

An import names something no version has. A directive is imported with its `@` (`"@key"`), a type
without (`"FieldSet"`). The message lists what the version has.

## "@shareable" and "@key" are both imported as "@x"

Two imports were renamed to the same name. Give each its own `as:`.

## An @link import is a string such as "@key", or an object such as { name: "@key", as: "@primaryKey" }

An entry of `import:` is neither. Check for a number, an enum value without quotes, or an object
without `name`.

## The "as" of the directive "@key" must be a directive name starting with "@"

A renamed import must keep its kind: `{ name: "@key", as: "@primaryKey" }` for a directive,
`{ name: "FieldSet", as: "Fields" }` for a type (the message then says `must be a type name without "@"`).

## The "as" of the federation @link must be a GraphQL name

The link's own `as:` becomes the prefix of what is not imported (`fed__shareable`), so it must be a
valid name: letters, digits and `_`, not starting with a digit.

## @shareable is not imported by the federation @link

The SDL applies a federation directive by its plain name, and the link does not import it. Import it, or
use the prefixed name:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
# or
type Product @key(fields: "id") {
	name: String @federation__shareable
}
```

## @composeDirective(name: "@audited") names a directive the type definitions do not declare

`@composeDirective` keeps one of your directives in the supergraph; the subgraph must declare it and
link its specification:

```graphql
extend schema
	@link(url: "https://example.org/audit/v1.0", import: ["@audited"])
	@composeDirective(name: "@audited")

directive @audited(by: String) on FIELD_DEFINITION
```

## @composeDirective takes the name of a directive with its "@"

Write `@composeDirective(name: "@audited")`, not `name: "audited"`.

## products.graphql:3:1: Syntax Error: ...

graphql could not parse the SDL at that position. For a bare string the file is `typeDefs` (or
`typeDefs[1]` for the second entry of an array); pass `new Source(sdl, 'products.graphql')` to get the
file name.

## Invalid type definitions: Unknown directive "@x"

From graxia's `createSchema`: the SDL applies a directive nothing declares. For a directive of your own,
add its `directive @x on ...` definition. This message has no position; search the SDL for `@x`.

## Invalid type definitions: Cannot extend type "Date" because it is not defined

`extend scalar Date` needs a `scalar Date` in the same subgraph document. Extensions of the other kinds
(`extend type`, `extend interface`, `extend union`, `extend enum`, `extend input`) may stand alone.

## Product is an entity of this subgraph (its @key is resolvable) and has no reference resolver

`Product` has a `@key`, so the router may ask this subgraph for it, and nothing says how to load it.
Add a reference resolver:

```ts
resolvers: {
	Product: {
		__resolveReference: (reference, ctx) => ctx.products.byId(reference.id),
	},
}
```

If this subgraph only points at `Product` and never resolves it, say so on the key:

```graphql
type Product @key(fields: "id", resolvable: false) {
	id: ID!
}
```

## Resolver Review.__resolveReference is defined but Review is not an entity of this subgraph

The resolvers give `__resolveReference` (or `__resolveReferences`) for a type that has no resolvable
`@key` in the SDL: the type is missing, has no `@key`, or all its keys are `resolvable: false`. Add the
key, or remove the resolver.

## Product defines both __resolveReference and __resolveReferences

A type is resolved per item or per batch, not both. Keep `__resolveReferences` to load a type in one
call, `__resolveReference` otherwise. The two may come from different maps of a `resolvers` array.

## Resolver Product.__resolveReference is defined more than once

Two maps of the `resolvers` array give the same reference resolver, as for any field. Keep one.

## Resolver Product.__resolveReference must be a function

The value under `__resolveReference` or `__resolveReferences` is not a function.

## @key(fields: "sku") names the field "sku", which Product does not have

The key selects a field the type does not declare in this subgraph (in a nested selection, the type of
the outer field). Fix the name, or declare the field, with `@external` when another subgraph resolves
it:

```graphql
type Product @key(fields: "sku") {
	sku: String! @external
}
```

## @key(fields: "id {") on Product is not a valid selection of fields

`fields` is a selection without its outer braces: field names separated by spaces, with braces for the
fields of a nested object, such as `"id"` or `"id organization { id }"`. An empty string is refused too.
`... is not a list of fields` is the same error for a fragment in the selection.

## @key on Product takes the key's fields as a string

Write `@key(fields: "id")`; `fields: id` or `fields: ["id"]` is not a string.

## "Review" is not an entity of this subgraph, so _entities cannot resolve its representation

A request-time error (`BAD_USER_INPUT`), at the index of the representation. The router sent a
`__typename` that is not a member of `_Entity` here: the supergraph was composed from another version of
this subgraph's SDL, or the type's keys are all `resolvable: false`. Compose again from the current
`_service { sdl }`. `A representation needs a "__typename" naming the entity type to resolve.` is the
same error for a representation without one.

## A representation (_Any) is an object with a "__typename" and the fields of a key

A request-time error: a value of `representations` is not an object. Send
`{ "__typename": "Product", "id": "1" }`.

## Product.__resolveReferences must return an array with one result per reference

Reported to `onUnexpected` (the client reads `Unexpected error.` on each item of that type). The batched
resolver returned something other than an array, or an array of another length. Return one result per
reference, in the order of the references, with `null` for the entities that do not exist:

```ts
__resolveReferences: async (references, ctx) => {
	const byId = new Map((await ctx.products.byIds(references.map((r) => r.id))).map((p) => [p.id, p]));
	return references.map((r) => byId.get(r.id) ?? null);
},
```

## The reference resolver of Product must return an object or null for each representation

Reported to `onUnexpected`. A reference resolver returned a string, a number or a boolean. Return the
entity as an object, or `null`.

## The reference resolver of the interface Media returned a value whose type is not an object type implementing Media

Reported to `onUnexpected`. For an entity interface, the returned value must be of an implementing type:
give it a `__typename`, or write `Media.__resolveType`.

## Property 'id' does not exist on type '{ __typename: "Product"; } & ...' (TypeScript)

The `reference` of a typed reference resolver (graphql-codegen with `federation: true`, or `entity`)
holds the fields of one `@key`. Two causes:

- The field is in no key of the entity. Add it to the `@key` in the SDL and regenerate, or to the `Key`
  of `entity<Ctx>()<Row, Key>`.
- The entity has several keys, so the reference is a union. Narrow it first:

```ts
__resolveReference: (reference, ctx) =>
	'id' in reference
		? ctx.products.byId(reference.id)
		: ctx.products.bySku(reference.sku),
```

## Object literal may only specify known properties, and '__resolveReferences' does not exist (TypeScript)

The same entry covers the other wording TypeScript gives it (TS2561):
`Object literal may only specify known properties, but '__resolveReferences' does not exist in type 'ProductResolvers<…>'. Did you mean to write '__resolveReference'?`

Either a map declared apart from the call is typed with codegen's `Resolvers`, which has
`__resolveReference` only: type it with `SubgraphResolvers<Ctx, Resolvers>`
(`createSubgraphSchema<Ctx, Resolvers>()` does it for a map written in the call). Or the type is not an
entity in the generated types: it has no `@key`, or all its keys are `resolvable: false`. See
[Typed entities](./guide/typed-entities.md).

## Type 'undefined' is not assignable to type 'ReferenceResult<…>' (TypeScript)

A batch typed from graphql-codegen takes, per item, what codegen gives `__resolveReference`: the entity,
`null`, an `Error`, or a promise of one. `undefined` is not one of them, and `Map.get` and `Array.find`
return it. End with `?? null`:

```ts
__resolveReferences: async (references, ctx) => {
	const byId = await ctx.products.mapByIds(references.map((r) => r.id));
	return references.map((reference) => byId.get(reference.id) ?? null);
},
```

The loose map and `entity` accept `undefined`.

## Property ''createSchema<Ctx>: these resolvers expect another context (see expected)'' is missing (TypeScript)

The typed map given to `createSubgraphSchema<Ctx, R>()` was written or generated for a context that
`Ctx` does not satisfy. `expected` in the message is the context its resolvers ask for: the field
resolvers, or `__resolveReference` and `__resolveReferences`. Point codegen's `contextType` at the
context type you give `createSubgraphSchema`, and wrap with the same one
(`SubgraphResolvers<AppContext, Resolvers>`, not another context).

A `SubgraphResolvers<Other, Resolvers>` value given to `createSubgraphSchema<AppContext, Resolvers>()`
is refused with a plain assignability error instead (`Types of parameters 'ctx' and 'ctx' are
incompatible … Property '…' is missing in type 'AppContext'`), not with the `createSchema<Ctx>`
property. The fix is the same.

## Type '"idd"' does not satisfy the constraint 'EntityKey<ProductRow>' (TypeScript)

The second type argument of `entity<Ctx>()<Row, Key>` names the fields of the entity's `@key`s, and
each must be a field of `Row`: `'id'`, `['sku', 'package']` for a key on two fields, a union for
several keys. An empty tuple is refused too.
