# @softistx/graxia-router

A federation router on [graxia](https://www.npmjs.com/package/@softistx/graxia): `createRouter` serves a Federation 2 supergraph as one GraphQL API on Bun, and resolves each field by calling the subgraph that owns it. What it returns is a graxia instance, so the limits, the cost analysis, CSRF, trusted documents, the introspection policy, plugins and telemetry of `createGraxia` all apply at the router, with the same options. In production the router masks what goes wrong in a subgraph: a client reads only the errors a subgraph gave a code, reduced to their message, path, code and fix.

> Status: 0.x, the API may change in a minor; follow the
> [roadmap](./docs/roadmap.md). A worked example is in the [federation example guide](./docs/guide/federation-example.md). Queries and mutations work today, over HTTP subgraphs and subgraphs run in process, with `@defer` and `@stream`
> across entity boundaries; subscriptions work over server-sent events and `graphql-transport-ws`.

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

`supergraph` is the supergraph SDL: the `supergraphSdl` that `composeSupergraph` of `@softistx/graxia-federation/compose` (`node_modules/@softistx/graxia-federation/docs/guide/composition.md`) returns, or the output of any Federation 2 composition. It names each subgraph and its url. Without it, the router [composes one at start](#in-process-subgraphs-and-composition-at-start) from `subgraphs`.

### Read it from a file or a url, and reload it

```ts
// Watched: a new supergraph.graphql is served without dropping a request.
const fromFile = createRouter({ supergraph: { file: 'supergraph.graphql' } });

// Polled with If-None-Match every 30 s (10 s by default).
const fromRegistry = createRouter({
	supergraph: {
		url: 'https://registry.example.com/supergraph.graphql',
		pollMs: 30_000,
	},
	reload: { drainMs: 10_000 }, // how long the replaced supergraph finishes its requests (30 s by default)
});

await fromFile.reload(); // read it now: { id, changed }
```

A `url` is read over https: a plain `http:` url is refused unless its host is `localhost`, `127.0.0.1` or `::1`, or `allowInsecure: true` is set, and a redirect to plain http is refused the same way (at most 5 redirects, `headers` go only to the origin you gave). The body is read as a stream and capped by `maxBytes` (10 MiB by default); a larger one is refused and the router keeps serving the supergraph it has.

A new supergraph is built and ready before it takes over, requests in flight finish on the schema they started on, and a bad one is kept out and reported to `onUnexpected`. See [the guide](./docs/guide/supergraph-and-hot-reload.md).

## Edge options

Every option of `createGraxia` except `schema` and `internalPlugins` is accepted and passed to core unchanged. A wrong value is thrown by `createRouter` itself, whatever the supergraph source (it runs core's `checkGraxiaOptions` first). The operation is checked once, at the router, before any subgraph is called:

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
	subgraphMaxResponseBytes: 5 * 1024 * 1024, // largest response body read; 10 MiB by default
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

`{ app, path, serverContext, timeoutMs, maxResponseBytes }` sets an app's endpoint path and the host context each call hands it; `serverContext` is required, and typed, when the app's host context has required keys. See the [guide](./docs/guide/in-process-subgraphs.md), which has a testing recipe.

## When a subgraph fails

The field it owns is `null` with one error, and the rest of the response is still answered by the other subgraphs:

| `extensions.code`       | when                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SUBGRAPH_UNAVAILABLE`  | the subgraph cannot be reached, or a proxy answers 502, 503 or 504 for it                                               |
| `SUBGRAPH_TIMEOUT`      | it did not answer within its timeout                                                                                    |
| `SUBGRAPH_BAD_RESPONSE` | it answered something that is not a GraphQL response, a body over `maxResponseBytes` (10 MiB by default), or a redirect |

With `maskErrors: false` the client reads these errors, with `extensions.subgraph` and a `fix`, and the errors a subgraph returns as they are.

A failure of the router's own query planner is not one field's: the planner could not plan a field because the supergraph does not match its subgraphs, so the response is `data: null` with `SUBGRAPH_PLAN_FAILED` (masked and reported to `onUnexpected` like the codes above). See [planner failures](./docs/guide/errors.md#planner-failures).

By default (core's `maskErrors`, masked whatever `NODE_ENV` says) the client reads `Unexpected error.` (`INTERNAL_SERVER_ERROR`, a correlation id) for the codes above and for every error a subgraph returned without an `extensions.code`, or with `INTERNAL_SERVER_ERROR`. An error a subgraph gave another code (`NOT_FOUND`, `UNAUTHENTICATED`…) is forwarded with its `message`, `path`, `extensions.code` and `extensions.fix`, and nothing else. Every error the router hides, whatever its place in the response, goes to `onUnexpected`, once the operation has run (see [errors](./docs/guide/errors.md#logging-what-was-masked)). What was masked goes to `onUnexpected` as a `SubgraphError` (or, for `SUBGRAPH_PLAN_FAILED`, a `PlanFailedError` with the planner's error in `cause`):

```ts
import {
	createRouter,
	PlanFailedError,
	SubgraphError,
} from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	onUnexpected(error, { correlationId }) {
		if (error instanceof SubgraphError)
			// code, subgraph, status (when there was an answer) and cause
			console.error(correlationId, error.code, error.subgraph, error.cause);
		else if (error instanceof PlanFailedError)
			// the supergraph does not match its subgraphs; the planner's error is the cause
			console.error(correlationId, error.code, error.cause);
		else console.error(correlationId, error);
	},
});
```

A `PlanFailedError` also has `code === 'SUBGRAPH_PLAN_FAILED'`, a check that survives two copies of the package, where `instanceof` does not.

`forwardSubgraphErrors: 'verbatim'` forwards what subgraphs return as is, whatever `maskErrors` says; see [its risk](./docs/guide/errors.md#forwardsubgrapherrors) first.

## Headers and signed calls

Nothing of the client's request reaches a subgraph, and no header of a subgraph reaches the client, unless `propagate` names it. `keys` signs every call, so a subgraph behind `subgraphAuth` answers the router and refuses direct traffic.

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();
const secret = process.env['SUBGRAPH_SECRET'];
if (!secret) throw new Error('SUBGRAPH_SECRET is not set.');

const router = createRouter({
	supergraph,
	propagate: {
		headers: ['authorization'], // to every subgraph
		perSubgraph: {
			accounts: { headers: ['cookie'], responseHeaders: ['set-cookie'] },
		},
	},
	keys: { kid: '2026-11', secret },
});
router.serve({ port: 4000 });
```

Header names are exact, without wildcards; hop-by-hop headers never cross, and each call carries the router's own `x-request-id`. Each token is signed for one subgraph, one body and the headers of the call (token v2; `signing: { version: 1 }` signs the body only, for a rollout, `signing.skipHeaders` leaves out headers a proxy changes, and `signing.bindSocketOperation` ties a `ws` token to the one subscription it opens), has a nonce and lives 30 seconds (`signing: { ttlSeconds }`), so a subgraph with a nonce cache accepts it once. The [guide](./docs/guide/router-security.md) has the defaults, the refusals and key rotation.

## Router plugins

`defineRouterPlugin` builds a graxia plugin with the phases only a router has: `onSupergraph`, `onPlan`, `onSubgraphRequest`, `onSubgraphResponse` and `onSubgraphError`. They share the per-request state of the core hooks, and `plugins` takes them beside graxia plugins and Envelop plugins (`fromEnvelop`).

```ts
import { createRouter, defineRouterPlugin } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const resilient = defineRouterPlugin({
	name: 'resilient',
	onSubgraphRequest({ headers }) {
		headers.set('x-via', 'router');
	},
	onSubgraphError({ operationType, attempt, retry }) {
		// Sent again, twice at most; never a mutation.
		if (operationType === 'query' && attempt < 3) retry();
	},
});

const router = createRouter({ supergraph, plugins: [resilient] });
router.serve({ port: 4000 });
```

The [guide](./docs/guide/router-plugins.md) has each phase, the order of the hooks, and what a phase can change.

## Plan record, plan cache and spans

`router.explain(text)` (or `router.explain({ document, variables?, operationName? })`) returns the plan of a query without calling a subgraph, a plugin reads the plan and the calls of a request with `planRecordOf(state)`, and `planCache` keeps plans per supergraph: in memory by default, or in any `KeyValueCache` such as `redisCache` from `@softistx/graxia-redis`; it feeds the record and `explain` and does not speed up execution. After a start and after a hot reload the router re-plans its hottest documents within a bound, and a swap changes the cache key, so a stale plan is never served. With `explain: true` (on under `graxia-router dev`) a request that sends `x-graxia-explain: 1` also gets `extensions.queryPlan` (the subgraph per field, the fetch order, the durations), only with `maskErrors: false`. With `@softistx/telemetry` installed it emits `graphql.router.plan` and `graphql.subgraph.request` spans and sends `traceparent` to each subgraph.

```ts
const router = createRouter({ supergraph, planCache: { max: 1000 } });

const plan = await router.explain('{ latestReview { body author { name } } }');
plan.steps.map(
	(step) => `${step.kind} ${step.typeName} -> ${step.fetches.join(',')}`,
);
```

The [guide](./docs/guide/plan-cache.md) has the record, the key, the warm-up and the spans.

## The graxia-router CLI and its config

`graxia-router` starts, composes and checks a router from `graxia-router.config.ts`, with `/healthz` and `/readyz` and a clean stop on `SIGINT` and `SIGTERM`. `defineRouterConfig` types the file, and its schema names the key path and a fix in every error. `parseRouterConfig` and `loadRouterConfig` (and `defineRouterConfig` again) are on the `@softistx/graxia-router/config` subpath, so the main entry loads no `zod`.

```ts
// graxia-router.config.ts
import { defineRouterConfig } from '@softistx/graxia-router';

export default defineRouterConfig({
	subgraphs: { users: { url: 'https://users.internal/graphql' } },
	server: { port: 4000 },
});
```

To load the file from code, import from the subpath: `import { loadRouterConfig } from '@softistx/graxia-router/config';` (see [In code](./docs/guide/config.md#in-code)).

```sh
bunx graxia-router start
bunx graxia-router compose --out supergraph.next.graphql --check supergraph.graphql   # exits 1 on a breaking change
bunx graxia-router check
bunx graxia-router dev     # runs the subgraph commands, recomposes on every SDL change, errors on an event stream
```

Exit codes: `0` ok, `1` a check or the composition failed, `2` a usage or config error. See the [CLI](./docs/guide/cli.md), [dev](./docs/guide/dev.md) and [config](./docs/guide/config.md) guides.

## MCP over the supergraph

```ts
import { createRouter } from '@softistx/graxia-router';
import { routerMcp } from '@softistx/graxia-router/mcp';

const router = createRouter({ supergraph: { file: 'supergraph.graphql' } });
const documents = await Bun.file('operations.json').json(); // persisted operations, one typed tool each
const mcp = routerMcp(router, { name: 'shop', operations: { documents } });

router.serve({
	port: 4000,
	routes: { '/mcp': (request, server) => mcp.fetch(request, { server }) },
});
```

One port then serves `/graphql` (HTTP, server-sent events and `graphql-transport-ws` subscriptions), the `health` probes if they are on, and `/mcp`. `routes` is Bun's `routes` option (a handler, a method map such as `{ POST: handler }`, or a `Response`); the router keeps its socket upgrade, so subscriptions work on that port. A route on a path of the router (`/graphql`, or its `path`, and the health paths), or a wildcard or parameter route that covers one, is refused with a `GraxiaConfigError`: mount `/mcp` and other routes on their own paths.

`{ server }` is the second argument of `mcp.fetch`: it gives `can` and `auth` the Bun server, to read the client's address. `router.dispose()` also disposes the MCP tools (the ones still draining included) before the router closes; `mcp.dispose()` by hand stays safe, before or after, and runs once.

An AI agent reads the supergraph's public schema (never an `@inaccessible` field) and calls its tools through the router. The tools are rebuilt when the supergraph changes; a supergraph they cannot be built for stops the previous tools (the endpoint answers 503 with the error) and is reported. `@tag` can drive `can`. Optional peer `@softistx/graxia-mcp`. See [MCP over the supergraph](./docs/guide/mcp.md).

## Compatibility

The router is checked on each change against Hive's [federation gateway audit](https://github.com/graphql-hive/federation-gateway-audit) (`@graphql-hive/federation-gateway-audit` 0.0.3), The Guild's open test suite for federation gateways; it is not an official Apollo suite. The router passes 197 of the 199 cases of the 46 suites.

| suite                   | cases failing | why                                                                                                                                                                                                                   |
| ----------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `partial-union-complex` | 2             | below a shareable path, the field of a union member one subgraph does not know is returned where the audit expects `null`; `@graphql-tools/federation`, which stitches the supergraph, keeps it that way (graxia#222) |

When a field cannot be planned at all (the supergraph gives no subgraph that can resolve it), the router answers `data: null` for the whole response, with the error, as the audit expects: see [errors that null the whole response](./docs/guide/errors.md#errors-that-null-the-whole-response).

## Documentation

The [documentation index](./docs/README.md) says which page to read when.

- [Guide: the router](./docs/guide/router.md)
- [Guide: federated subscriptions](./docs/guide/federated-subscriptions.md)
- [Guide: in-process subgraphs and composition at start](./docs/guide/in-process-subgraphs.md)
- [Guide: the supergraph from a file or a url, and hot reload](./docs/guide/supergraph-and-hot-reload.md)
- [Guide: router security, headers and signed calls](./docs/guide/router-security.md)
- [Guide: router plugins](./docs/guide/router-plugins.md)
- [Guide: the config file](./docs/guide/config.md)
- [Guide: the graxia-router CLI](./docs/guide/cli.md)
- [Guide: graxia-router dev](./docs/guide/dev.md)
- [Guide: errors and masking](./docs/guide/errors.md)
- [Guide: a worked example](./docs/guide/federation-example.md)
- [Troubleshooting](./docs/troubleshooting.md)
- [Roadmap](./docs/roadmap.md)
