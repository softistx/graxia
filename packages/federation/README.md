# @softistx/graxia-federation

Apollo Federation v2 subgraphs on [graxia](https://www.npmjs.com/package/@softistx/graxia): build a subgraph schema from
SDL with its federation `@link`, get the directive definitions of the linked version, and serve `_service { sdl }`.

> Status: not published yet. This package is private while the federation work lands; follow the
> [roadmap](./docs/roadmap.md). Today it builds the subgraph schema and serves `_service`; entities
> (`_entities`, `__resolveReference`) are next.

## Requirements

- [Bun](https://bun.sh) 1.4.4 or later (the `engines` field).
- `@softistx/graxia` and `graphql` `^17.1.0` as peer dependencies.
- `typescript` is an optional peer, for types. Use `"moduleResolution": "bundler"` in your
  `tsconfig.json`; `nodenext` is not supported.

Exports: `createSubgraphSchema`, `federationDirectives`, `FEDERATION_VERSIONS`, `LATEST_FEDERATION_VERSION` and the types
`SubgraphSchemaOptions`, `SubgraphTypeDefs`, `FederationVersion`.

## A subgraph schema

`createSubgraphSchema` takes what graxia's `createSchema` takes. The SDL carries its own
`extend schema @link(...)`; the definitions of `@key`, `@shareable` and the rest are added for you.

```ts
import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { Source } from 'graphql';

type AppContext = {
	products: { byId(id: string): { id: string; name: string } | undefined };
};

const typeDefs = new Source(
	`
	extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key", "@shareable"])

	type Query { product(id: ID!): Product }
	type Product @key(fields: "id") {
		id: ID!
		name: String @shareable
	}
	`,
	'products.graphql', // named in error messages: products.graphql:4:15: ...
);

const schema = createSubgraphSchema<AppContext>()({
	typeDefs,
	resolvers: {
		Query: { product: (_parent, { id }, ctx) => ctx.products.byId(id) },
	},
});

const graxia = createGraxia({ schema, context: () => ({ products }) });
```

`{ _service { sdl } }` now answers the document as you wrote it, with its `@link` and every directive
application, which is what a composer reads. See the [subgraph guide](./docs/guide/subgraph.md) for
versions, renames, `@composeDirective` and the errors.

## The directives alone

For a `GraphQLSchema` you build yourself, `federationDirectives(version)` returns the directives of a
version as `GraphQLDirective` objects (`@link` included).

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

## Documentation

See [`docs/`](./docs) for the guides, troubleshooting and roadmap of this package.
