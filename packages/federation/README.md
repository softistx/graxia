# @softistx/graxia-federation

Apollo Federation v2 subgraphs on [graxia](https://www.npmjs.com/package/@softistx/graxia): build a subgraph schema from
SDL with its federation `@link`, get the directive definitions of the linked version, serve `_service { sdl }`,
and resolve entities for `_entities`, one by one or in one batched call per type.

> Status: not published yet. This package is private while the federation work lands; follow the
> [roadmap](./docs/roadmap.md). Today it builds the subgraph schema, serves `_service` and
> `_entities` with references typed from the keys, and refuses the calls its router did not sign.

## Requirements

- [Bun](https://bun.sh) 1.4.4 or later (the `engines` field).
- `@softistx/graxia` and `graphql` `^17.1.0` as peer dependencies.
- `typescript` is an optional peer, for types. Use `"moduleResolution": "bundler"` in your
  `tsconfig.json`; `nodenext` is not supported.

## Subpaths

| Subpath                             | What it holds                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `@softistx/graxia-federation`       | The subgraph schema, the directives, entities and the `subgraphAuth` plugin.                 |
| `@softistx/graxia-federation/token` | The router token alone, on Web Crypto: sign and check a call with no dependency on the rest. |

Exports of `.`: `createSubgraphSchema`, `entity`, `federationDirectives`, `subgraphAuth`, `FEDERATION_VERSIONS`,
`LATEST_FEDERATION_VERSION`, `FEDERATION_ERROR_CODES` and the types `SubgraphSchemaOptions`, `SubgraphTypeDefs`,
`FederationVersion`, `SubgraphResolvers`, `SubgraphTypeResolvers`, `ReferenceResolver`, `ReferencesResolver`,
`ReferenceResult`, `EntityResolvers`, `EntityKey`, `EntityReference`, `SubgraphAuthOptions`, `FederationErrorCode`,
`SubgraphKey`, `SubgraphKeySet`, `SubgraphKeys`.

Exports of `./token`: `signSubgraphToken`, `verifySubgraphToken`, `SUBGRAPH_TOKEN_HEADER`, `SUBGRAPH_TOKEN_PARAM`,
`FEDERATION_ERROR_CODES`, `DEFAULT_TOKEN_TTL_SECONDS`, `DEFAULT_SKEW_SECONDS`, `DEFAULT_MAX_TTL_SECONDS` and the types
`SignSubgraphTokenOptions`, `VerifySubgraphTokenOptions`, `SubgraphTokenVerdict`, `SubgraphTokenSubject`,
`SubgraphTokenRefusalCode`, `FederationErrorCode`, `SubgraphKey`, `SubgraphKeySet`, `SubgraphKeys`.

## A subgraph schema

`createSubgraphSchema` takes what graxia's `createSchema` takes. The SDL carries its own
`extend schema @link(...)`; the definitions of `@key`, `@shareable` and the rest are added for you.

```ts
import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { Source } from 'graphql';

type ProductRow = { id: string; sku: string; name: string };

type AppContext = {
	products: {
		byId(id: string): ProductRow | undefined;
		bySku(sku: string): ProductRow | undefined;
		byIds(ids: readonly string[]): Promise<ProductRow[]>;
	};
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
		// a type with a @key is an entity: say how to load it from its key
		Product: {
			__resolveReference: ({ id }, ctx) => ctx.products.byId(id),
		},
	},
});

const graxia = createGraxia({ schema, context: () => ({ products }) });
```

`{ _service { sdl } }` now answers the document as you wrote it, with its `@link` and every directive
application, which is what a composer reads. See the [subgraph guide](./docs/guide/subgraph.md) for
versions, renames, `@composeDirective` and the errors.

## Entities

A type with a `@key` needs a reference resolver: `__resolveReference` for one representation, or
`__resolveReferences` for all the representations of the type in one call.

```ts
const schema = createSubgraphSchema<AppContext>()({
	typeDefs,
	resolvers: {
		Product: {
			__resolveReferences: async (references, ctx) => {
				const rows = await ctx.products.byIds(references.map((r) => r.id));
				const byId = new Map(rows.map((row) => [row.id, row]));
				// one result per reference, in the same order; null when there is none
				return references.map((r) => byId.get(r.id) ?? null);
			},
		},
	},
});
```

`_entities` answers in the order of the request; a `null` or an error stays on its own item. A missing
reference resolver or a `@key` naming an unknown field is refused when the schema is built. See the
[entities guide](./docs/guide/entities.md).

## Typed references

The `reference` can be typed from the `@key`, so a mistyped key field is a compile error. With
graphql-codegen (`federation: true`), give the generated `Resolvers` as the second generic:
`createSubgraphSchema` wraps it in `SubgraphResolvers<Ctx, Resolvers>`, which adds the batched
`__resolveReferences` to what codegen types, and refuses a map typed for another context.

```ts
import {
	createSubgraphSchema,
	type SubgraphResolvers,
} from '@softistx/graxia-federation';
import type { Resolvers } from './generated';

const resolvers: SubgraphResolvers<AppContext, Resolvers> = {
	Product: {
		// references: readonly ({ __typename: 'Product' } & { id: string })[]
		__resolveReferences: (references, ctx) =>
			ctx.products.byIds(references.map((reference) => reference.id)),
	},
};

const schema = createSubgraphSchema<AppContext, Resolvers>()({
	typeDefs,
	resolvers,
});
```

Without codegen, `entity` types one entity from a row type and the names of its key fields:

```ts
import { createSubgraphSchema, entity } from '@softistx/graxia-federation';

const schema = createSubgraphSchema<AppContext>()({
	typeDefs,
	resolvers: {
		// type Product @key(fields: "id") @key(fields: "sku")
		Product: entity<AppContext>()<ProductRow, 'id' | 'sku'>({
			__resolveReference: (reference, ctx) =>
				'id' in reference
					? ctx.products.byId(reference.id)
					: ctx.products.bySku(reference.sku),
		}),
	},
});
```

See the [typed entities guide](./docs/guide/typed-entities.md).

## Calls signed by the router

`_entities` and `_service` are for the router. `subgraphAuth` refuses the requests the router did not
sign, with a `401` and a `fix`:

```ts
import { createGraxia } from '@softistx/graxia';
import {
	createSubgraphSchema,
	subgraphAuth,
} from '@softistx/graxia-federation';

const graxia = createGraxia({
	schema: createSubgraphSchema()({ typeDefs, resolvers }),
	plugins: [
		subgraphAuth({
			name: 'products',
			keys: {
				current: { kid: '2026-11', secret: process.env.SUBGRAPH_SECRET! },
			},
			// protect: 'federation' keeps the public fields open
		}),
	],
});
```

A caller signs the exact body it sends, with the `./token` subpath:

```ts
import {
	SUBGRAPH_TOKEN_HEADER,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env.SUBGRAPH_SECRET! };
const body = JSON.stringify({ query: '{ _service { sdl } }' });
const token = await signSubgraphToken({ name: 'products', key, body });
await fetch('https://products.internal/graphql', {
	method: 'POST',
	headers: {
		'content-type': 'application/json',
		[SUBGRAPH_TOKEN_HEADER]: token,
	},
	body,
});
```

The token covers the body, not the headers or the URL. Two keys for rotation, the clock skew, the longest
life a token may claim, a nonce cache against replay and the WebSocket form are in the
[securing a subgraph guide](./docs/guide/securing-a-subgraph.md).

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
