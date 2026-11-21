# The router

`createRouter` serves a Federation 2 supergraph as one GraphQL API. Clients send their operations to the
router; it checks them like any graxia endpoint, then resolves each field by calling the subgraph that
owns it and puts the answers together.

- [Serving a supergraph](#serving-a-supergraph)
- [What the router returns](#what-the-router-returns)
- [Edge options](#edge-options)
- [How subgraphs are called](#how-subgraphs-are-called)
- [Urls and timeouts](#urls-and-timeouts)
- [Errors](#errors)
- [Testing](#testing)
- [Not yet](#not-yet)

## Serving a supergraph

The router needs the supergraph SDL: the schema composition produces from the subgraphs, with the
`join__*` directives that say which subgraph owns which field and where each subgraph listens.
`composeSupergraph` of [`@softistx/graxia-federation/compose`](../../../federation/docs/guide/composition.md)
makes it; any Federation 2 composition does.

```ts
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { createRouter } from '@softistx/graxia-router';

const composed = await composeSupergraph([
	{
		name: 'users',
		url: 'http://localhost:4001/graphql',
		file: 'users.graphql',
	},
	{
		name: 'products',
		url: 'http://localhost:4002/graphql',
		file: 'products.graphql',
	},
	{
		name: 'reviews',
		url: 'http://localhost:4003/graphql',
		file: 'reviews.graphql',
	},
]);
if (!composed.ok)
	throw new Error(composed.errors.map((e) => e.message).join('\n'));

const router = createRouter({ supergraph: composed.supergraphSdl });
router.serve({ port: 4000 });
```

In production, compose in CI, commit or ship the supergraph file, and read it at start:

```ts
const router = createRouter({
	supergraph: await Bun.file('supergraph.graphql').text(),
});
```

`supergraph` is the SDL text, not a path. `createRouter` throws a `GraxiaConfigError` at once when the
text is not a supergraph or an option cannot be used (see
[Troubleshooting](../troubleshooting.md#createrouter)); it does not call the subgraphs to build its
schema, so the router starts while they are still starting.

## What the router returns

A `Router` is a graxia instance: the same object `createGraxia` returns, over the supergraph.

| member                              | what it does                                                           |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `fetch(request)`                    | handles one request; mount it in your own `Bun.serve`                  |
| `serve(options)`                    | starts `Bun.serve` with the router                                     |
| `execute({ document, … })`          | runs one operation in process, through the same pipeline               |
| `schema`                            | the public API schema: the supergraph without the federation machinery |
| `ready`, `dispose()`                | plugin setup, and graceful shutdown                                    |
| `upgrade`, `isUpgrade`, `websocket` | the WebSocket endpoint                                                 |
| `limits`, `trustedDocuments`        | the limits and the trusted-documents mode in force                     |

```ts
// In your own server, beside other routes.
Bun.serve({
	port: 4000,
	routes: {
		'/health': () => new Response('ok'),
		'/graphql': (request) => router.fetch(request),
	},
});

// On shutdown: waits for the operations in flight.
await router.dispose();
```

`router.schema` has no `_entities`, `_service` or `join__*`: it is what a client can query, and what
introspection shows when it is on.

## Edge options

`RouterOptions` is every option of `createGraxia` except `schema`, plus the router's own (`supergraph`,
`subgraphs`, `subgraphTimeoutMs`). The core options are passed to core unchanged, and each check runs once,
at the router, on the client's operation, before any subgraph is called:

```ts
const router = createRouter({
	supergraph,
	path: '/graphql',
	limits: { depth: 8, aliases: 30, cost: { max: 5_000, defaultListSize: 20 } },
	csrf: { requireHeader: ['x-graphql-client'] },
	trustedDocuments: { manifest, mode: 'strict' },
	introspection: false,
	plugins: [auth, rateLimit],
	onUnexpected: (error, info) => logger.error({ error, ...info }),
});
```

- **Limits and cost** count the client's operation against the public schema. An operation over a limit
  is refused with `GRAPHQL_VALIDATION_FAILED` and no subgraph sees it.
- **CSRF** and the origin checks protect the router's endpoint, as on any graxia endpoint.
- **Trusted documents** are the client's documents, by id. The queries the router sends to subgraphs are
  its own and are not in the manifest.
- **Introspection** follows `NODE_ENV` (off in production) unless you set it.
- **Plugins** run once per client operation, not once per subgraph call.
- **The host context** is typed like `createGraxia`'s: `createRouter<{ db: Db }>({ … })`, then
  `router.fetch(request, { db })`.

The subgraphs keep their own limits and checks; a subgraph that must only answer the router uses
[`subgraphAuth`](../../../federation/docs/guide/securing-a-subgraph.md).

## How subgraphs are called

- **One HTTP `POST` per step of the plan**, as JSON (`{ query, variables, operationName }`), with
  `accept: application/graphql-response+json, application/json`. Root fields owned by different subgraphs
  are fetched in parallel.
- **Entities are batched**: the entities of one type needed at one step go to their subgraph in a single
  `_entities` call, whatever the number of rows. A list of 50 products with their reviews is one call to
  the products subgraph and one to the reviews subgraph, not 51.
- **Mutations run in order**: the root fields of a mutation are sent one after the other, each waiting for
  the one before, also when they belong to different subgraphs.
- **No client header is forwarded.** A subgraph receives the two headers above and nothing of the client's
  request (no `authorization`, no `cookie`). Passing headers by allow-list is on the
  [roadmap](../roadmap.md).
- **A client that leaves aborts the calls.** When the client's request is aborted, the subgraph calls in
  flight are aborted too.

## Urls and timeouts

Each subgraph is called at the url the supergraph gives it. `subgraphs` changes one without composing
again, by the subgraph's name:

```ts
const router = createRouter({
	supergraph,
	subgraphs: {
		users: { url: process.env.USERS_URL ?? 'http://localhost:4001/graphql' },
	},
});
```

A call that takes longer than its timeout, body included, is aborted and fails with `SUBGRAPH_TIMEOUT`.
The default is 30 seconds (`DEFAULT_SUBGRAPH_TIMEOUT_MS`):

```ts
const router = createRouter({
	supergraph,
	subgraphTimeoutMs: 10_000, // every subgraph
	subgraphs: { reports: { timeoutMs: 60_000 } }, // this one
});
```

## Errors

A failure in one subgraph does not fail the response. The field that needed it is `null` (or its nearest
nullable parent, by GraphQL's rules), the error says where, and the other subgraphs' data is returned.

### Errors a subgraph returns

The `errors` of a subgraph's response are forwarded with their `message`, their `extensions` (`code`,
`fix`…) and a `path` in the client's operation. A graxia subgraph has already masked what must be masked.
Outside production the router adds `extensions.subgraph`:

```json
{
	"data": { "order": null },
	"errors": [
		{
			"message": "Order not found.",
			"path": ["order"],
			"extensions": {
				"code": "NOT_FOUND",
				"fix": "Check the id.",
				"subgraph": "orders"
			}
		}
	]
}
```

### Calls that fail

| code                    | when                                                             | `extensions`                 |
| ----------------------- | ---------------------------------------------------------------- | ---------------------------- |
| `SUBGRAPH_UNAVAILABLE`  | the connection failed, or 502, 503 or 504 without a GraphQL body | `subgraph`, `fix`, `status`? |
| `SUBGRAPH_TIMEOUT`      | no answer within the timeout                                     | `subgraph`, `fix`            |
| `SUBGRAPH_BAD_RESPONSE` | a body that is not JSON, or JSON without `data` or `errors`      | `subgraph`, `fix`, `status`  |

A GraphQL body is read whatever the HTTP status, so a subgraph that refuses with a 401 and `errors` gives
its own error, not `SUBGRAPH_BAD_RESPONSE`.

Outside production the client reads them:

```json
{
	"message": "The users subgraph did not answer within 10000 ms.",
	"path": ["me"],
	"extensions": {
		"code": "SUBGRAPH_TIMEOUT",
		"subgraph": "users",
		"fix": "Make the subgraph answer faster, or raise subgraphTimeoutMs (or the timeoutMs of this subgraph) in createRouter."
	}
}
```

With `NODE_ENV=production` (read when `createRouter` is called) they are masked like any unexpected error,
and the response names no subgraph:

```json
{
	"message": "Unexpected error.",
	"path": ["me"],
	"extensions": {
		"code": "INTERNAL_SERVER_ERROR",
		"fix": "Retry later; quote the correlationId when you report it.",
		"correlationId": "0f9c…"
	}
}
```

The original goes to `onUnexpected` as a `SubgraphError` (`code`, `subgraph`, `status`, `cause`), with the
same correlation id:

```ts
import { createRouter, SubgraphError } from '@softistx/graxia-router';

const router = createRouter({
	supergraph,
	onUnexpected(error, { correlationId }) {
		if (error instanceof SubgraphError)
			metrics.increment('subgraph.failure', {
				subgraph: error.subgraph,
				code: error.code,
			});
		logger.error({ correlationId, error });
	},
});
```

`ROUTER_ERROR_CODES` lists the three codes; `maskError` of `createGraxia` still replaces the masker.

## Testing

The router works with core's test client, in process and without a socket:

```ts
import { createTestClient } from '@softistx/graxia/testing';

const router = createRouter({
	supergraph,
	subgraphs: { users: { url: usersUrl } },
});
const client = createTestClient(router);

const { data, errors, status } = await client.query(
	'{ me { name reviews { body } } }',
);
```

Start each subgraph on a free local port and point the router at it:

```ts
const users = Bun.serve({
	hostname: '127.0.0.1',
	port: 0,
	fetch: usersGraxia.fetch,
});
const usersUrl = `http://127.0.0.1:${users.port}/graphql`;
// …
await users.stop(true);
await router.dispose();
```

## Not yet

These come with the next steps of the [roadmap](../roadmap.md):

- **Subscriptions**: a subscription sent to the router is refused with `SUBSCRIPTION_NOT_SUPPORTED`.
- **`@defer` and `@stream`** across subgraphs.
- **Headers** forwarded to subgraphs, and signed subgraph calls.
- **Reloading the supergraph** without restarting: today one router serves the supergraph it was created
  with.
- **Retries** and plugin phases around a subgraph call.
