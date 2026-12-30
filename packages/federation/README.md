# @softistx/graxia-federation

Apollo Federation v2 subgraphs on [graxia](https://www.npmjs.com/package/@softistx/graxia): build a subgraph schema from
SDL with its federation `@link`, get the directive definitions of the linked version, serve `_service { sdl }`,
resolve entities for `_entities`, one by one or in one batched call per type, compose the subgraphs into
a supergraph with errors that say where and what to fix, and check a supergraph against the one it
replaces for breaking changes.

> Status: 0.x, the API may change in a minor; follow the
> [roadmap](./docs/roadmap.md). A worked example is in the
> router's federation example guide (`node_modules/@softistx/graxia-router/docs/guide/federation-example.md`). The package builds the subgraph schema, serves `_service` and
> `_entities` with references typed from the keys, refuses the calls its router did not sign,
> composes subgraphs into a supergraph, and checks a supergraph for breaking changes against the previous
> one.

## Requirements

- [Bun](https://bun.sh) 1.4.4 or later (the `engines` field).
- `@softistx/graxia` and `graphql` `^17.1.0` as peer dependencies.
- `@theguild/federation-composition` `^0.27.2 || ^0.30.0` (MIT) is an optional peer, needed by `composeSupergraph` only:
  `bun add @theguild/federation-composition` in the process that composes.
- `typescript` is an optional peer, for types. Use `"moduleResolution": "bundler"` in your
  `tsconfig.json`; `nodenext` is not supported.

## Subpaths

| Subpath                               | What it holds                                                                                                                            |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `@softistx/graxia-federation`         | The subgraph schema, the directives, entities and the `subgraphAuth` plugin.                                                             |
| `@softistx/graxia-federation/compose` | `composeSupergraph` over the SDL of the subgraphs, on the optional composer peer, and `checkSupergraph` against the previous supergraph. |
| `@softistx/graxia-federation/token`   | The router token alone, on Web Crypto: sign and check a call with no dependency on the rest.                                             |

Exports of `.`: `createSubgraphSchema`, `entity`, `federationDirectives`, `subgraphAuth`, `FEDERATION_VERSIONS`,
`LATEST_FEDERATION_VERSION`, `FEDERATION_ERROR_CODES` and the types `SubgraphSchemaOptions`, `SubgraphTypeDefs`,
`FederationVersion`, `SubgraphResolvers`, `SubgraphTypeResolvers`, `ReferenceResolver`, `ReferencesResolver`,
`ReferenceResult`, `EntityResolvers`, `EntityKey`, `EntityReference`, `SubgraphAuthOptions`, `FederationErrorCode`,
`SubgraphKey`, `SubgraphKeySet`, `SubgraphKeys`.

Exports of `./compose`: `composeSupergraph`, `formatCompositionErrors`, `checkSupergraph`, `apiSchemaFromSupergraph`
and the types `SupergraphSubgraph`, `SupergraphResult`, `SupergraphSuccess`, `SupergraphFailure`, `CompositionError`,
`CompositionErrorLocation`, `SupergraphCheckResult`, `SupergraphCheckSuccess`, `SupergraphCheckFailure`,
`SupergraphCheckError`, `SupergraphChange`, `SupergraphChangeSeverity`, `ApiSchemaResult`, `ApiSchemaError`.

Exports of `./token` (a v2 verdict carries `version` and `headers`; `HeaderSource` types the `headers` option): `signSubgraphToken`, `verifySubgraphToken`, `assertSigningKey`, `SUBGRAPH_TOKEN_HEADER`,
`SUBGRAPH_TOKEN_PARAM`, `FEDERATION_ERROR_CODES`, `DEFAULT_TOKEN_TTL_SECONDS`, `DEFAULT_SKEW_SECONDS`, `DEFAULT_MAX_TTL_SECONDS`, `MAX_TOKEN_LENGTH`, `isHeaderName`, `MAX_COVERED_HEADERS`, `MAX_HEADER_NAME_LENGTH` and the types
`SignSubgraphTokenOptions`, `VerifySubgraphTokenOptions`, `SubgraphTokenVerdict`, `SubgraphTokenSubject`,
`SubgraphTokenRefusalCode`, `FederationErrorCode`, `HeaderSource`, `TokenVersion`, `SubgraphKey`, `SubgraphKeySet`, `SubgraphKeys`.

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
				current: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
			},
			// protect: 'federation' keeps the public fields open
			// onRefused: ({ code, reason }) => logger.warn({ code, reason }), to see why a call was refused; the refusal waits for it, so keep it fast and bounded
		}),
	],
});
```

A caller signs the headers it sends and the exact body, with the `./token` subpath (token v2). The headers
it lists in `coverHeaders` are read from `headers`, which must be the headers of the call:

```ts
import {
	SUBGRAPH_TOKEN_HEADER,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! };
const body = JSON.stringify({ query: '{ _service { sdl } }' });
const headers = {
	'content-type': 'application/json',
	authorization: 'Bearer …',
	'x-user-id': 'u1',
};
const token = await signSubgraphToken({
	name: 'products',
	key,
	body,
	headers,
	coverHeaders: ['authorization', 'x-user-id'],
});
await fetch('https://products.internal/graphql', {
	method: 'POST',
	headers: { ...headers, [SUBGRAPH_TOKEN_HEADER]: token },
	body,
});
```

A captured call replayed with a forged `authorization` or `x-user-id` is refused once the subgraph demands
the headers with `subgraphAuth({ signedHeaders: ['authorization', 'x-user-id'], minTokenVersion: 2 })`
(see [signed headers](./docs/guide/securing-a-subgraph.md#signed-headers-v2)). Without `coverHeaders` the
token is v1 and covers the body only:

```ts
const token = await signSubgraphToken({ name: 'products', key, body });
```

A WebSocket token can be tied to the one subscription it opens (v3): sign it with `operation` and
`coverHeaders`, and the subgraph opens that operation only, once; `requireBoundSockets: true` refuses
the unbound sockets (see [bound sockets](./docs/guide/securing-a-subgraph.md#a-socket-token-bound-to-its-operation-v3)):

```ts
const token = await signSubgraphToken({
	name: 'products',
	key,
	ws: true,
	operation: { query, variables },
	coverHeaders: [],
});
```

The URL is not covered. Two keys for rotation, the clock skew, the longest
life a token may claim, a nonce cache against replay and the WebSocket form (the token is checked at `connection_init`, and a refused socket closes with `4401` before the acknowledgement; a socket lives at most `maxConnectionAgeSeconds`, then closes with `4403`; a signed event stream ends at the same age with a last `next` event carrying the error code `SUBGRAPH_TOKEN_EXPIRED`, then `complete`; the router reopens both with a new token) are in the
[securing a subgraph guide](./docs/guide/securing-a-subgraph.md).

## Compose a supergraph

`composeSupergraph` builds the supergraph a router serves from the SDL of each subgraph, given as a file
or as text. It runs on the MIT composer `@theguild/federation-composition`, the optional peer of the
[requirements](#requirements).

```ts
import {
	composeSupergraph,
	formatCompositionErrors,
} from '@softistx/graxia-federation/compose';

const result = await composeSupergraph([
	{
		name: 'products',
		url: 'http://products.internal/graphql',
		file: 'products.graphql',
	},
	{
		name: 'reviews',
		url: 'http://reviews.internal/graphql',
		file: 'reviews.graphql',
	},
]);

if (!result.ok) {
	console.error(formatCompositionErrors(result.errors));
	process.exit(1);
}
await Bun.write('supergraph.graphql', result.supergraphSdl); // result.id is its SHA-256
```

A composition that fails does not throw. Each error has the composer's `code` and `message`, the
`subgraph`, `file`, `line` and `column` it points at, and a `fix`:

```
The subgraphs do not compose (1 error).

products.graphql:7:3 (subgraph "products"): INVALID_FIELD_SHARING
  and reviews.graphql:4:3 (subgraph "reviews")
  Non-shareable field "Product.name" is resolved from multiple subgraphs: it is resolved from subgraphs "products" and "reviews" and defined as non-shareable in all of them
  Fix: Add @shareable to the field in every subgraph that resolves it, or keep it in one subgraph and mark it @external in the others. To move the field, use @override(from: "<subgraph>") in its new subgraph.
```

graxia builds federation v2.0 to v2.9, which the composer accepts. See the [composition guide](./docs/guide/composition.md) for
the error fields, how positions are found and the frequent codes.

### Check for breaking changes

`checkSupergraph` compares a new supergraph with the one it replaces, as a client of the router sees them:
both are reduced to their API schema (the `join__` and `@link` machinery taken out, what `@inaccessible`
hides removed), then compared with graphql's `findSchemaChanges`.

```ts
import { checkSupergraph } from '@softistx/graxia-federation/compose';

// the supergraph being served, and the one just composed (`result.supergraphSdl`)
declare const previousSdl: string;
declare const nextSdl: string;

const check = checkSupergraph(previousSdl, nextSdl);
if (!check.ok) throw new Error(check.errors[0]?.message); // an SDL that cannot be read
for (const { type, message, fix } of check.breaking) {
	console.error(`${type}: ${message}\n  Fix: ${fix}`);
}
if (check.breaking.length > 0) process.exit(1);
```

Each change is `breaking`, `dangerous` or `safe`, with graphql's `type` and `message` and a `fix`. `ok: true`
says the comparison ran; the new supergraph can replace the previous one when `breaking` is empty. A field that gains
`@inaccessible` counts as removed, and a field that moves between subgraphs is no change.
`apiSchemaFromSupergraph(sdl)` gives the API schema alone. See
[checking for breaking changes](./docs/guide/composition.md#checking-for-breaking-changes).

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

## Compatibility

The subgraph is checked against [Apollo's subgraph compatibility suite](https://github.com/apollographql/apollo-federation-subgraph-compatibility)
(`@apollo/federation-subgraph-compatibility` 3.0.1). Its `products` schema is a fixture subgraph in this
repository (`packages/federation/src/compat`, not shipped in the installed package), and each of its cases is a spec that runs on every change.

| Suite case              | Required | Status        | What is checked                                                                                                                              |
| ----------------------- | -------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `_service`              | yes      | supported     | `_service { sdl }` holds the schema as written, plus the definitions of `@cost` and `@listSize` when it applies them without importing them. |
| `@link`                 | yes      | supported     | One federation `@link`, importing federation names only.                                                                                     |
| `@key` (single)         | yes      | supported     | `_entities` resolves `User` by `email`.                                                                                                      |
| `@key` (multi)          | no       | supported     | `_entities` resolves `DeprecatedProduct` by `sku package`.                                                                                   |
| `@key` (composite)      | no       | supported     | `_entities` resolves `ProductResearch` by `study { caseNumber }`.                                                                            |
| repeatable `@key`       | no       | supported     | `_entities` resolves `Product` by each of its three keys, in the order asked.                                                                |
| `@requires`             | no       | supported     | The field is computed from the `@external` fields the representation carries.                                                                |
| `@provides`             | no       | supported     | The subgraph answers the provided field itself.                                                                                              |
| `@shareable`            | no       | supported     | In the SDL; the shared type's fields resolve.                                                                                                |
| `@tag`                  | no       | supported     | In the SDL.                                                                                                                                  |
| `@override`             | no       | supported     | In the SDL; the field taken over is answered, by a query and by `_entities`.                                                                 |
| `@inaccessible`         | no       | supported     | In the SDL; the subgraph still serves the field.                                                                                             |
| `@composeDirective`     | no       | supported     | The custom `@link`, its `@composeDirective` and the directive definition are in the SDL.                                                     |
| `@interfaceObject`      | no       | supported     | `_entities` resolves the `@interfaceObject` entity and its added fields.                                                                     |
| federated tracing, ftv1 | no       | not supported | The `apollo-federation-include-trace` header is ignored: no `extensions.ftv1`.                                                               |

The cases the suite sends through Apollo Router (`@requires`, `@override`, `@interfaceObject`) are checked
with the request a router sends the subgraph for them. The three required cases also run on every
federation version from v2.0 to v2.9, the suite's schema on v2.3 (the version it links) to v2.9, and the
directive cases on v2.3. The suite's schema is refused below v2.3, where `@interfaceObject` does not exist
(see [troubleshooting](./docs/troubleshooting.md#interfaceobject-needs-federation-v23-or-later-and-this-link-asks-for-v20)).

The suite itself accepts a federation `@link` from v2.0 to v2.7 only: a subgraph that links v2.8 or v2.9
fails its required `@link` case, though graxia serves those versions.

To check your own subgraph against the suite, it must implement the suite's `products` schema and return
its reference data: the suite queries those exact types and values. The fixture linked above is a complete
example. Serve it, then run the suite's CLI:

```sh
APOLLO_ELV2_LICENSE=accept npx @apollo/federation-subgraph-compatibility@3.0.1 pm2 --endpoint http://localhost:4001/graphql
```

The suite itself is MIT; the variable accepts the [Elastic License 2.0](https://go.apollo.dev/elv2) of the
Apollo Router and composition binaries that Rover downloads for the run. The run uses ports 4000, 4002,
4003 and 8088 beside your subgraph's, and the suite asks for Node 24 or later and npm 11.6 or later.

## Documentation

See [`docs/`](./docs) for the guides, troubleshooting and roadmap of this package.
