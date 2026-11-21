# Subgraph schema

`createSubgraphSchema` builds the `GraphQLSchema` of an Apollo Federation v2 subgraph. It is graxia's
`createSchema` plus four things:

1. it reads the federation `@link` of your SDL;
2. it adds the directive and type definitions of that version, under the names your link gives them;
3. it serves `_service { sdl }`;
4. it serves `_entities` from the reference resolvers of your entities; see [Entities](./entities.md).

## Build one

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
		// Product has a @key, so it needs a reference resolver: see the entities guide
		Product: {
			__resolveReference: ({ id }, ctx) => ctx.products.byId(id),
		},
	},
});
```

```graphql
# products.graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)

type Query {
	product(id: ID!): Product
}

type Product @key(fields: "id") {
	id: ID!
	name: String @shareable
}
```

The call is curried like `createSchema`: the first generic is the context, an optional second one types
the resolvers as graphql-codegen's `Resolvers`. The result is a plain `GraphQLSchema` for `createGraxia`.

### Options

| option        | type                                                            | what it does                                                                              |
| ------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `typeDefs`    | `string`, graphql `Source`, `DocumentNode`, or an array of them | The SDL. A `Source` names its file for error messages; a bare string is named `typeDefs`. |
| `resolvers`   | one map or an array of maps                                     | As in `createSchema`, plus `__resolveReference` or `__resolveReferences` on each entity.  |
| `incremental` | `false`                                                         | Leaves `@defer` and `@stream` out, so graphql's plain `execute` runs the schema.          |

Several entries are concatenated into one document, so `extend type` across files works:

```ts
createSubgraphSchema()({
	typeDefs: [
		new Source(linkSdl, 'schema.graphql'),
		new Source(productSdl, 'product.graphql'),
		new Source(reviewSdl, 'review.graphql'),
	],
});
```

## The federation `@link`

The SDL must link the federation specification once, on `extend schema` or on the `schema` definition:

```graphql
extend schema
	@link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])
```

### Versions

`v2.0` to `v2.9` (`FEDERATION_VERSIONS`; `LATEST_FEDERATION_VERSION` is `v2.9`). The version decides which
directives exist and their shape:

| version | adds                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------- |
| v2.0    | `@key`, `@requires`, `@provides`, `@external`, `@shareable`, `@extends`, `@override`, `@inaccessible`, `@tag`, `FieldSet` |
| v2.1    | `@composeDirective`                                                                                                       |
| v2.2    | `@shareable` becomes repeatable                                                                                           |
| v2.3    | `@interfaceObject`; `@tag` on `SCHEMA`                                                                                    |
| v2.4    | nothing new                                                                                                               |
| v2.5    | `@authenticated`, `@requiresScopes`, `Scope`                                                                              |
| v2.6    | `@policy`, `Policy`                                                                                                       |
| v2.7    | `@override(label:)`                                                                                                       |
| v2.8    | `@context`, `@fromContext`, `ContextFieldValue`                                                                           |
| v2.9    | `@cost`, `@listSize`                                                                                                      |

Importing or applying a directive from a later version than the link's is refused at build time, with
the version to raise to.

### Imports, prefixes and renames

A name in `import:` is used as is. Anything not imported carries the `federation__` prefix:

```graphql
extend schema
	@link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])

type Product @key(fields: "id") {
	id: ID!
	name: String @federation__shareable # not imported
}
```

The same holds for types: `FieldSet` when imported, `federation__FieldSet` otherwise;
`federation__Scope`, `federation__Policy` and `federation__ContextFieldValue` unless you import them.

Rename one import with `as:`, keeping the `@` of a directive:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: [{ name: "@key", as: "@primaryKey" }, "@shareable"]
	)

type Product @primaryKey(fields: "id") {
	id: ID!
}
```

Rename the prefix with the link's own `as:`:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		as: "fed"
		import: ["@key"]
	)

type Query {
	ok: Boolean @fed__shareable
}
```

Definitions your SDL already declares (a `directive @key ...` pasted from another tool) are kept; only
the missing ones are added.

### `@cost` and `@listSize`

graxia already defines `@cost` and `@listSize` for its cost limit, with the same shape as federation
v2.9.

- **Imported** (`import: ["@cost", "@listSize"]`, v2.9): they are the federation ones. graxia's cost
  limit reads them in the subgraph as before.
- **Not imported**: they are graxia's own and local to the subgraph. `_service.sdl` then carries their
  definitions after your document, so a composer reads two directives of the subgraph and leaves them out
  of the supergraph: the router does not see the weights. Import them to have them in the supergraph. See
  [Composition](./composition.md#cost-and-listsize).

## `_service { sdl }`

The schema gets `scalar _Any`, `type _Service { sdl: String! }` and `_service: _Service!` on the query
root (`Query`, or the one your `schema { query: ... }` names). A document with no query type gets one,
so a subgraph of mutations only still builds.

`sdl` is the print of your document as written: the `@link`, your types and every directive application.
It leaves out what was added (the federation definitions, `_service`, `_Entity`, `_entities`), which a
composer adds itself. The one addition is the definition of `@cost` and `@listSize` when you apply them
without importing them ([above](#cost-and-listsize)).

```ts
import { createTestClient } from '@softistx/graxia/testing';

const client = createTestClient(createGraxia({ schema }));
const { data } = await client.query<{ _service: { sdl: string } }>(
	'{ _service { sdl } }',
);
await Bun.write('products.subgraph.graphql', data?._service.sdl ?? '');
```

## Custom directives in the supergraph: `@composeDirective`

A `@link` to another specification is left alone and reaches `_service.sdl` untouched. To keep a
directive of yours in the supergraph, declare it, link its specification and name it in
`@composeDirective` (federation v2.1 or later):

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@composeDirective"]
	)
	@link(url: "https://example.org/audit/v1.0", import: ["@audited"])
	@composeDirective(name: "@audited")

directive @audited(by: String) on FIELD_DEFINITION

type Query {
	orders: [Order!]! @audited(by: "finance")
}
```

The build checks that the name starts with `@` and that the document declares that directive.

## The directives for a hand-built schema

`federationDirectives(version?)` returns `GraphQLDirective` objects under their plain names, plus `@link`.
`@cost` and `@listSize` are left out, since they are graxia's `costDirectives`.

```ts
import { costDirectives } from '@softistx/graxia';
import { federationDirectives } from '@softistx/graxia-federation';
import { GraphQLSchema, specifiedDirectives } from 'graphql';

const schema = new GraphQLSchema({
	query,
	directives: [
		...specifiedDirectives,
		...costDirectives,
		...federationDirectives('v2.9'),
	],
});
```

A schema built this way does not serve `_service`; use `createSubgraphSchema` for a subgraph.

## Errors

Every refusal is a `GraxiaConfigError` thrown when the schema is built, never at request time. A message
about the SDL starts with `file:line:column`:

```
products.graphql:7:15: @shareable is not imported by the federation @link. Add "@shareable" to its import list, or write @federation__shareable.
```

The file is the `Source` name; a `Source` built with a `locationOffset` (SDL embedded in another file)
reports positions in that file. A `DocumentNode` parsed with `noLocation: true` gives messages without
a position. [Troubleshooting](../troubleshooting.md) lists each message.

## Traps

- **No `@link`, no subgraph.** Federation v1 schemas (directives without a `@link`) are refused.
- **A type with a resolvable `@key` needs a reference resolver.** A subgraph that only points at the
  type writes `@key(fields: "id", resolvable: false)`. See [Entities](./entities.md).
- **`extend scalar` needs its `scalar`.** An extension of any other kind may stand alone
  (`extend type Product @key(...) { ... }`): its empty type is added to the built schema.
- **Only the default name of `@link`** is supported: linking the link specification itself under another name is not.
- **An explicit `schema { mutation: Mutation }` with no `query`** is refused by graphql; drop the `schema` block or name a query type.
