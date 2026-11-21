# @softistx/graxia-router

A federation router on [graxia](../core): `createRouter` serves a Federation 2 supergraph as one GraphQL API on Bun, and resolves each field by calling the subgraph that owns it. What it returns is a graxia instance, so the limits, the cost analysis, CSRF, trusted documents, the introspection policy, error masking, plugins and telemetry of `createGraxia` all apply at the router, with the same options.

> Status: not published yet. The package is private until the router effort is complete; follow the
> [roadmap](./docs/roadmap.md). Queries and mutations over HTTP subgraphs work today; subscriptions,
> `@defer`, header propagation and hot reload come next.

## Install

```sh
bun add @softistx/graxia-router @softistx/graxia graphql
```

Bun only (`>= 1.4.4`), graphql 17 only.

## Serve a supergraph

```ts
import { createRouter } from '@softistx/graxia-router';

const router = createRouter({
	supergraph: await Bun.file('supergraph.graphql').text(),
});

router.serve({ port: 4000 });
```

`supergraph` is the supergraph SDL: the `supergraphSdl` that `composeSupergraph` of [`@softistx/graxia-federation/compose`](../federation/docs/guide/composition.md) returns, or the output of any Federation 2 composition. It names each subgraph and its url.

## Edge options

Every option of `createGraxia` except `schema` is accepted and passed to core unchanged. The operation is checked once, at the router, before any subgraph is called:

```ts
const router = createRouter({
	supergraph,
	limits: { depth: 8, cost: { max: 5_000 } },
	trustedDocuments: { manifest, mode: 'strict' },
	introspection: false,
	plugins: [auth],
});
```

## Subgraph urls and timeouts

```ts
const router = createRouter({
	supergraph,
	subgraphTimeoutMs: 10_000, // every subgraph; 30 000 by default
	subgraphs: {
		users: { url: 'http://users.internal:4001/graphql' },
		reviews: { timeoutMs: 2_000 },
	},
});
```

## When a subgraph fails

The field it owns is `null` with one error, and the rest of the response is still answered by the other subgraphs:

| `extensions.code`       | when                                                                      |
| ----------------------- | ------------------------------------------------------------------------- |
| `SUBGRAPH_UNAVAILABLE`  | the subgraph cannot be reached, or a proxy answers 502, 503 or 504 for it |
| `SUBGRAPH_TIMEOUT`      | it did not answer within its timeout                                      |
| `SUBGRAPH_BAD_RESPONSE` | it answered something that is not a GraphQL response                      |

Outside production the error carries `extensions.subgraph` and a `fix`. With `NODE_ENV=production` it is masked like any unexpected error (`Unexpected error.`, `INTERNAL_SERVER_ERROR`, a correlation id) and the original `SubgraphError` goes to `onUnexpected`.

## Documentation

- [Guide: the router](./docs/guide/router.md)
- [Troubleshooting](./docs/troubleshooting.md)
- [Roadmap](./docs/roadmap.md)
