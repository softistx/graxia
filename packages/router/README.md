# @softistx/graxia-router

A federation router on [graxia](../core): `createRouter` serves a Federation 2 supergraph as one GraphQL API on Bun, and resolves each field by calling the subgraph that owns it. What it returns is a graxia instance, so the limits, the cost analysis, CSRF, trusted documents, the introspection policy, plugins and telemetry of `createGraxia` all apply at the router, with the same options. In production the router masks what goes wrong in a subgraph: a client reads only the errors a subgraph gave a code, reduced to their message, path, code and fix.

> Status: not published yet. The package is private until the router effort is complete; follow the
> [roadmap](./docs/roadmap.md). Queries and mutations work today, over HTTP subgraphs and subgraphs run in process; subscriptions,
> `@defer`, header propagation and hot reload come next.

## Install

```sh
bun add @softistx/graxia-router @softistx/graxia graphql
```

Bun only (`>= 1.4.4`), graphql 17 only. To let the router compose the supergraph itself from
[its subgraphs](#in-process-subgraphs-and-composition-at-start), also install the composer, an optional
peer:

```sh
bun add @softistx/graxia-federation @theguild/federation-composition
```

## Serve a supergraph

```ts
import { createRouter } from '@softistx/graxia-router';

const router = createRouter({
	supergraph: await Bun.file('supergraph.graphql').text(),
});

router.serve({ port: 4000 });
```

`supergraph` is the supergraph SDL: the `supergraphSdl` that `composeSupergraph` of [`@softistx/graxia-federation/compose`](../federation/docs/guide/composition.md) returns, or the output of any Federation 2 composition. It names each subgraph and its url. Without it, the router [composes one at start](#in-process-subgraphs-and-composition-at-start) from `subgraphs`.

## Edge options

Every option of `createGraxia` except `schema` is accepted and passed to core unchanged. The operation is checked once, at the router, before any subgraph is called:

```ts
import { definePlugin } from '@softistx/graxia';
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();
// The documents your clients may send, by id (Relay, graphql-codegen or Apollo format).
const manifest = await Bun.file('persisted-documents.json').json();

const audit = definePlugin({
	name: 'audit',
	onExecute: ({ args }) => console.info('operation', args.operationName),
});

const router = createRouter({
	supergraph,
	limits: { depth: 8, cost: { max: 5_000 } },
	trustedDocuments: { manifest, mode: 'strict' },
	introspection: false,
	plugins: [audit],
});
```

A plugin's required context is checked as `createGraxia` checks it; `createRouter<Host>()({ … })` types the host context explicitly.

## Subgraph urls and timeouts

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	subgraphTimeoutMs: 10_000, // every subgraph; 30 000 by default
	subgraphs: {
		users: { url: 'http://users.internal:4001/graphql' },
		reviews: { timeoutMs: 2_000 },
	},
});
```

## In-process subgraphs and composition at start

`subgraphs` also takes the subgraphs themselves: apps of this process, urls, or a mix. The router reads each SDL (`{ _service { sdl } }`), composes the supergraph when it starts and calls an app through its `fetch`, without a socket. Composition needs the composer, and the example below builds its subgraph with `@softistx/graxia-federation`: `bun add @softistx/graxia-federation @theguild/federation-composition`.

```ts
import { createGraxia } from '@softistx/graxia';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { createRouter } from '@softistx/graxia-router';

const users = createGraxia({
	schema: createSubgraphSchema()({
		typeDefs: await Bun.file('users.graphql').text(),
		resolvers: { Query: { me: () => ({ id: 'u1', name: 'Ada' }) } },
	}),
});

const router = createRouter({
	subgraphs: {
		users, // an app: called in process
		reviews: { url: 'http://reviews.internal:4002/graphql' },
	},
});
await router.ready; // rejects with the composition errors, in a readable format

router.serve({ port: 4000 });
```

`{ app, path, serverContext, timeoutMs }` sets an app's endpoint path and the host context each call hands it; `serverContext` is required, and typed, when the app's host context has required keys. `keys` signs every call for subgraphs that use `subgraphAuth`. See the [guide](./docs/guide/in-process-subgraphs.md), which has a testing recipe.

## When a subgraph fails

The field it owns is `null` with one error, and the rest of the response is still answered by the other subgraphs:

| `extensions.code`       | when                                                                      |
| ----------------------- | ------------------------------------------------------------------------- |
| `SUBGRAPH_UNAVAILABLE`  | the subgraph cannot be reached, or a proxy answers 502, 503 or 504 for it |
| `SUBGRAPH_TIMEOUT`      | it did not answer within its timeout                                      |
| `SUBGRAPH_BAD_RESPONSE` | it answered something that is not a GraphQL response, or a redirect       |

Outside production the client reads these errors, with `extensions.subgraph` and a `fix`, and the errors a subgraph returns as they are.

With `NODE_ENV=production` the client reads `Unexpected error.` (`INTERNAL_SERVER_ERROR`, a correlation id) for the three codes above and for every error a subgraph returned without an `extensions.code`, or with `INTERNAL_SERVER_ERROR`. An error a subgraph gave another code (`NOT_FOUND`, `UNAUTHENTICATED`…) is forwarded with its `message`, `path`, `extensions.code` and `extensions.fix`, and nothing else. What was masked goes to `onUnexpected` as a `SubgraphError`:

```ts
import { createRouter, SubgraphError } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	onUnexpected(error, { correlationId }) {
		if (error instanceof SubgraphError)
			// code, subgraph, status (when there was an answer) and cause
			console.error(correlationId, error.code, error.subgraph, error.cause);
		else console.error(correlationId, error);
	},
});
```

`forwardSubgraphErrors: 'verbatim'` forwards what subgraphs return as is, in production too; see [its risk](./docs/guide/errors.md#forwardsubgrapherrors) first.

## Compatibility

The router is checked on each change against Hive's [federation gateway audit](https://github.com/graphql-hive/federation-gateway-audit) (`@graphql-hive/federation-gateway-audit` 0.0.3), The Guild's open test suite for federation gateways; it is not an official Apollo suite. The router passes 194 of the 199 cases of the 46 suites.

| suite                             | cases failing | why                                                                                                                                                                                                                              |
| --------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `corrupted-supergraph-node-id`    | 2             | the audit expects `data: null` when a field cannot be planned at all; the router answers `null` for that field, with its error, and keeps the rest of the data. Temporary: [#221](https://github.com/softistx/graxia/issues/221) |
| `non-resolvable-interface-object` | 1             | the same, temporary too                                                                                                                                                                                                          |
| `partial-union-complex`           | 2             | below a shareable path, the field of a union member one subgraph does not know is returned where the audit expects `null`; the cause is being looked into ([#222](https://github.com/softistx/graxia/issues/222))                |

## Documentation

The [documentation index](./docs/README.md) says which page to read when.

- [Guide: the router](./docs/guide/router.md)
- [Guide: in-process subgraphs and composition at start](./docs/guide/in-process-subgraphs.md)
- [Guide: errors and masking](./docs/guide/errors.md)
- [Troubleshooting](./docs/troubleshooting.md)
- [Roadmap](./docs/roadmap.md)
