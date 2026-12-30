# The router

`createRouter` serves a Federation 2 supergraph as one GraphQL API. Clients send their operations to the
router; it checks them like any graxia endpoint, then resolves each field by calling the subgraph that
owns it and puts the answers together.

- [Serving a supergraph](#serving-a-supergraph)
- [What the router returns](#what-the-router-returns)
- [Edge options](#edge-options)
- [How subgraphs are called](#how-subgraphs-are-called)
- [Urls and timeouts](#urls-and-timeouts)
- [In-process subgraphs and composition at start](./in-process-subgraphs.md) (its own page)
- [Subscriptions](#subscriptions)
- [Options](#options)
- [The config file and the CLI](./config.md) (its own page, with the [CLI](./cli.md) and [`graxia-router dev`](./dev.md))
- [Plan record, plan cache and spans](./plan-cache.md) (its own page)
- [Errors and masking](./errors.md) (its own page)
- [Testing](#testing)
- [Compatibility](#compatibility)
- [Not yet](#not-yet)

## Serving a supergraph

The router needs the supergraph SDL: the schema composition produces from the subgraphs, with the
`join__*` directives that say which subgraph owns which field and where each subgraph listens.
`composeSupergraph` of `@softistx/graxia-federation/compose` (`node_modules/@softistx/graxia-federation/docs/guide/composition.md`)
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
import { createRouter } from '@softistx/graxia-router';

const router = createRouter({
	supergraph: await Bun.file('supergraph.graphql').text(),
});
```

`supergraph` is the SDL text here; to read it from a file or a url and reload it, see
[supergraph and hot reload](./supergraph-and-hot-reload.md). `createRouter` throws a `GraxiaConfigError` at once when the
text is not a supergraph or an option cannot be used (see
[Troubleshooting](../troubleshooting.md#createrouter)); it does not call the subgraphs to build its
schema, so the router starts while they are still starting.

## What the router returns

A `Router` is a graxia instance: the same object `createGraxia` returns, whose schema is the supergraph's
public API.

| member                              | what it does                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------- |
| `fetch(request)`                    | handles one request; mount it in your own `Bun.serve`                               |
| `serve(options)`                    | starts `Bun.serve` with the router; `routes` mounts more paths (`/mcp`) on its port |
| `execute({ document, … })`          | runs one operation in process, through the same pipeline                            |
| `schema`                            | the public API schema: the supergraph without the federation machinery              |
| `ready`, `dispose()`                | plugin setup (and composition, see below), and graceful shutdown                    |
| `upgrade`, `isUpgrade`, `websocket` | the WebSocket endpoint                                                              |
| `limits`, `trustedDocuments`        | the limits and the trusted-documents mode in force                                  |

A router created without `supergraph` [composes it from its subgraphs](./in-process-subgraphs.md#composition-at-start-and-ready)
in the background. `ready` then also waits for the composition, and rejects with its errors; until it
resolves, `fetch` and `execute` wait, and `schema`, `limits`, `trustedDocuments`, `websocket`, `serve`,
`upgrade` and `isUpgrade` throw a `GraxiaConfigError` that says to await `ready` first. `dispose` does not
wait: it [gives the start up](./in-process-subgraphs.md#composition-at-start-and-ready).

```ts
import { createRouter } from '@softistx/graxia-router';

const router = createRouter({
	supergraph: await Bun.file('supergraph.graphql').text(),
});

// In your own server, beside other routes.
Bun.serve({
	port: 4000,
	routes: {
		'/health': () => new Response('ok'),
		'/graphql': (request) => router.fetch(request),
	},
});

// Or let the router own the server and add your routes to its port:
// `/graphql` (HTTP, SSE, subscriptions over WebSocket) and `/version` share it.
router.serve({
	port: 4000,
	routes: { '/version': () => new Response('1.0.0') },
});

// On shutdown: waits for the operations in flight.
await router.dispose();
```

`router.schema` has no `_entities`, `_service` or `join__*`: it is what a client can query, and what
introspection shows when it is on.

## Edge options

`RouterOptions` is every option of `createGraxia` except `schema` and `internalPlugins`, plus the router's own (see
[Options](#options)). The core options are passed to core unchanged, and each check runs once, at the
router, on the client's operation, before any subgraph is called:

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
	path: '/graphql',
	limits: { depth: 8, aliases: 30, cost: { max: 5_000, defaultListSize: 20 } },
	csrf: { requireHeader: ['x-graphql-client'] },
	trustedDocuments: { manifest, mode: 'strict' },
	introspection: false,
	plugins: [audit],
	onUnexpected: (error, info) => console.error(info.correlationId, error),
});
```

- **Limits and cost** count the client's operation against the public schema. An operation over a limit
  is refused with `GRAPHQL_VALIDATION_FAILED` and no subgraph sees it.
- **CSRF** and the origin checks protect the router's endpoint, as on any graxia endpoint.
- **Trusted documents** are the client's documents, by id. The queries the router sends to subgraphs are
  its own and are not in the manifest.
- **Introspection** follows `NODE_ENV` (off in production) unless you set it.
- **Plugins** run once per client operation, not once per subgraph call.
- **Masking** is core's, and the router adds its own rule for what subgraphs return: see
  [Errors and masking](./errors.md).

The subgraphs keep their own limits and checks; a subgraph that must only answer the router uses
`subgraphAuth` (`node_modules/@softistx/graxia-federation/docs/guide/securing-a-subgraph.md`).

### The router's own plugins

`createRouter` adds plugins of its own through core's
`internalPlugins` (`node_modules/@softistx/graxia/docs/guide/plugins.md#internal-plugins-of-a-package-built-on-graxia`).
In every core stage they run after all of yours, `enforce: 'post'` ones included, so their after-hooks run
before yours and the execute function they wrap goes around the one a plugin of yours set. They are not
listed in `setup({ plugins })`, and they take no name from you: a plugin of yours may be named
`router:…`. `createRouter` does not take `internalPlugins` itself.

| Plugin                  | Added                                                         | What it does                                                                                            |
| ----------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `router:critical-error` | always                                                        | applies the [`data: null` rule](./errors.md#errors-that-null-the-whole-response)                        |
| `router:state`          | always                                                        | carries the operation's state to the subgraph calls, for the [router phases](./router-plugins.md)       |
| `router:propagate`      | always                                                        | forwards the headers `propagate` names and the router's `x-request-id`, and sends response headers back |
| `router:sign`           | when `keys` is set                                            | signs each call to a subgraph, after every hook of yours                                                |
| one per `onSupergraph`  | when a plugin of yours has the hook, under that plugin's name | runs the hook as its `setup`, so a hook that throws is named like a `setup` that throws                 |

The phases of a [router plugin](./router-plugins.md) (`onPlan`, `onSubgraphRequest`…) are not core stages
and are not reached through this seam: they run in the order of your `plugins`, with `router:propagate`
before all of them (`enforce: 'pre'` included) and `router:sign` after all of them (`enforce: 'post'`
included): see [plugins and the built-ins](./router-security.md#plugins-and-the-built-ins).

A plugin's `setup` runs once and its `onDispose` once in the life of the router. A router may serve several
supergraphs in its life ([hot reload](./supergraph-and-hot-reload.md)), and this holds whatever number it serves: see [`setup` and `onDispose`](./router-plugins.md#setup-and-ondispose).

### The host context and the plugins' context

The host context is typed like `createGraxia`'s, and every plugin's required context
(`definePlugin<In>()`) is checked against what the host, the `context` factory and the plugins before it
provide. The curried form names the host explicitly and keeps the check:

```ts
import { definePlugin } from '@softistx/graxia';
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

interface Host {
	tenant: string;
}

const needsTenant = definePlugin<{ tenant: string }>()({
	name: 'needs-tenant',
	onContext: ({ context }) => ({ schemaName: `tenant_${context.tenant}` }),
});

const router = createRouter<Host>()({ supergraph, plugins: [needsTenant] });

export default {
	fetch: (request: Request) => router.fetch(request, { tenant: 'acme' }),
};
```

Without `Host`, the same plugin is a type error on `plugins` ("plugin "needs-tenant" needs
context.tenant, which nothing provides"). As with `createGraxia`, do not write `createRouter<Host>({ … })`
with a type argument on the direct call: it turns inference, and so the check, off. See
core's context guide (`node_modules/@softistx/graxia/docs/guide/context.md#what-the-compiler-checks`).

## How subgraphs are called

- **One `POST` per step of the plan**, as JSON (`{ query, variables, operationName }`), with
  `accept: application/graphql-response+json, application/json`. Root fields owned by different subgraphs
  are fetched in parallel.
- **Over HTTP, or in process.** A subgraph with a url is called with Bun's `fetch`. A subgraph given as an
  app is handed the same request through its own `fetch`, without a socket; see
  [in-process subgraphs](./in-process-subgraphs.md). Everything below holds for both.
- **Entities are batched**: the entities of one type needed at one step go to their subgraph in a single
  `_entities` call, whatever the number of rows. A list of 50 products with their reviews is one call to
  the products subgraph and one to the reviews subgraph, not 51.
- **Mutations run in order**: the root fields of a mutation are sent one after the other, each waiting for
  the one before, also when they belong to different subgraphs.
- **Headers cross by allow-list.** A subgraph receives `content-type: application/json`, the `accept`
  header above and `x-request-id`, the router's id for the client's request; nothing of the client's
  request (no `authorization`, no `cookie`) unless [`propagate`](./router-security.md) names it. No header
  of a subgraph's response reaches the client either, `set-cookie` included, unless it is named.
- **With `keys`, each call is signed.** It also carries `x-graxia-subgraph-token`, signed for the
  subgraph's name and that exact body, which a subgraph checks with `subgraphAuth`. The `name` given to
  `subgraphAuth` must equal the subgraph's name at the router: the key of its entry in `subgraphs`, or its
  name in the supergraph. Each token has a nonce and a short life. See
  [signed calls](./router-security.md#signed-calls-keys-and-signing).
- **A client that leaves aborts the calls.** When the client's request is aborted, the subgraph calls in
  flight are aborted too.
- **Redirects are not followed.** A subgraph that answers a 3xx fails with `SUBGRAPH_BAD_RESPONSE`: the
  router's request, and what it carries, never goes to an address the supergraph did not name.

## Urls and timeouts

Each subgraph is called at the url the supergraph gives it. `subgraphs` changes one without composing
again, by the subgraph's name:

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	subgraphs: {
		users: { url: process.env['USERS_URL'] ?? 'http://localhost:4001/graphql' },
	},
});
```

A url is `http:` or `https:` and carries no user name or password; anything else is a `GraxiaConfigError`.

A call that takes longer than its timeout, body included, is aborted and fails with `SUBGRAPH_TIMEOUT`.
The default is 30 seconds (`DEFAULT_SUBGRAPH_TIMEOUT_MS`):

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	subgraphTimeoutMs: 10_000, // every subgraph
	subgraphs: { reports: { timeoutMs: 60_000 } }, // this one
});
```

A timeout is a whole number of milliseconds from 1 to 2 147 483 647 (`MAX_SUBGRAPH_TIMEOUT_MS`, about 24
days: the longest delay a timer holds). There is no way to turn it off.

A subgraph's response body is read as a stream and capped at 10 MiB (`DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES`),
so a subgraph cannot make the router buffer any amount. Set `subgraphMaxResponseBytes` for every subgraph, or
`maxResponseBytes` (a whole number of bytes, at least 1) on an entry, which wins. A `Content-Length` over the cap fails at once, and a body that grows past
it is cut (the reader is cancelled), including the body of an in-process app; both fail the call with `SUBGRAPH_BAD_RESPONSE`, whose message names the
cap and never repeats the body. It covers the answers of a call, the SDL read at composition and a refused
subscription; an established event stream is not capped as a whole, since it lives as long as the subscription.

```ts
const router = createRouter({
	supergraph,
	subgraphMaxResponseBytes: 2 * 1024 * 1024, // every subgraph
	subgraphs: { reports: { maxResponseBytes: 50 * 1024 * 1024 } }, // this one may answer more
});
```

## Options

The router's own options; every other option is `createGraxia`'s, documented in
core's guides (`node_modules/@softistx/graxia/docs/README.md`). Their types are exported: `RouterSharedOptions` (the options
below but the first two), `RouterSource` (`supergraph`, `subgraphs`, or both), `SubgraphEntry` (one entry
of `subgraphs`) and `UrlSubgraph` (its `{ url?, sdl?, timeoutMs?, maxResponseBytes? }` form).

| Option                     | Type                                                            | Default                                               | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | --------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `supergraph`               | `string`                                                        | none                                                  | The supergraph SDL (the text, not a path). It names the subgraphs and their urls. Required unless `subgraphs` is what the router composes.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `subgraphs`                | `Record<string, entry>`                                         | `{}`                                                  | With `supergraph`: changes the url, the timeout or the response size cap (`maxResponseBytes`, 10 MiB) of a subgraph (`{ url?, timeoutMs?, maxResponseBytes?, subscriptions? }`) or serves it from an app, by its composed name (`{ app, subscriptions? }`); an unknown name is a `GraxiaConfigError`. Without it: the subgraphs to compose at start, each an app, `{ app, path?, serverContext?, timeoutMs?, maxResponseBytes?, subscriptions? }` (`'sse'` only) or `{ url, sdl?, timeoutMs?, maxResponseBytes?, subscriptions? }`; see [in-process subgraphs](./in-process-subgraphs.md). |
| `keys`                     | `{ kid, secret }` or `{ current, previous? }`                   | none                                                  | Signs every call to a subgraph (`x-graxia-subgraph-token`, with a nonce), for subgraphs that use `subgraphAuth`; see [router security](./router-security.md#signed-calls-keys-and-signing).                                                                                                                                                                                                                                                                                                                                                                                                |
| `signing`                  | `{ ttlSeconds?, version?, skipHeaders?, bindSocketOperation? }` | `{ ttlSeconds: 30, version: 2 }`                      | The life of each token in seconds, the token version (`2` covers the headers of each call, `1` the body only, for a rollout) the headers a v2 token leaves out and `bindSocketOperation` (`true` ties a `ws` token to its operation, default `false`). Needs `keys`.                                                                                                                                                                                                                                                                                                                       |
| `propagate`                | `{ headers?, responseHeaders?, perSubgraph? }`                  | none                                                  | The client's request headers forwarded to subgraphs and the subgraphs' response headers sent back, by name; nothing crosses by default. See [router security](./router-security.md).                                                                                                                                                                                                                                                                                                                                                                                                       |
| `subgraphTimeoutMs`        | `number`                                                        | `30_000`                                              | How long one subgraph call may take, body included, before `SUBGRAPH_TIMEOUT`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `subgraphMaxResponseBytes` | `number`                                                        | `10_485_760`                                          | The most bytes the router reads from one subgraph response when the subgraph sets no `maxResponseBytes`; more fails the call with `SUBGRAPH_BAD_RESPONSE`.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `planCache`                | `false \| { store?, max?, ttlMs?, keyPrefix?, warmup? }`        | in-memory LRU, 500 plans, one hour                    | Caches the plan of each document per supergraph, re-plans the hottest documents after a start and a swap, and lets routers share plans through a store; `false` turns it off. See [plan record, plan cache and spans](./plan-cache.md).                                                                                                                                                                                                                                                                                                                                                    |
| `forwardSubgraphErrors`    | `'coded' \| 'verbatim'`                                         | `'coded'`; `'verbatim'` when `maskErrors` is `false`  | Which errors returned by a subgraph a client reads; see [Errors and masking](./errors.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `explain`                  | `boolean`                                                       | `false` (`true` in [`dev`](./dev.md))                 | Adds `extensions.queryPlan` to the result of a request that sends `x-graxia-explain: 1`: the subgraph per field, the fetch order and the durations. Only when `maskErrors` is `false` (core's default masks), never without the header, never for a streamed result. See [explain over HTTP](./plan-cache.md#explain-over-http).                                                                                                                                                                                                                                                           |
| `health`                   | `boolean \| { livePath?, readyPath?, drainDelayMs? }`           | `false` (`true` in the [CLI](./cli.md#health-probes)) | Answers `/healthz` and `/readyz` in `router.serve`, which then listens before `router.ready` and answers `503` until a supergraph is served. `router.fetch` does not answer them. On `dispose` the listener stays up for `drainDelayMs` (`1000`; `0` closes at once) while `/readyz` answers `503` `disposing`.                                                                                                                                                                                                                                                                            |

`router.explain({ document, variables?, operationName? })` (or `router.explain(text)`) returns the plan of a
query or a mutation as a `PlanRecord` without calling a subgraph; see [plan record, plan cache and spans](./plan-cache.md#routerexplain).
When `@softistx/telemetry` is installed the router also emits the `graphql.router.plan` and
`graphql.subgraph.request` spans and sends `traceparent` to each subgraph.

## `@defer` and `@stream`

The router serves incremental delivery with core's executor over the stitched schema, in the same
formats as any graxia endpoint: `multipart/mixed` and server-sent events (see
`@defer` and `@stream` (`node_modules/@softistx/graxia/docs/guide/incremental.md`)). A client that sends `@defer` and an
`Accept` for one of them gets the initial payload first and the deferred ones as they are ready.

```graphql
query {
	latestReview {
		body
		author {
			id
			... @defer {
				name # a field of an entity another subgraph owns
			}
		}
	}
}
```

Here the initial payload carries the review's `body` and the author's `id`; the router then fetches the
author's `name` from the subgraph that owns it and sends it as the deferred payload. The initial payload does not wait for that
fetch.

- **The gain is across entity boundaries.** The router defers its own steps, not the subgraphs': the
  fields of one subgraph fetch arrive together, in one answer, so a deferred fragment gains only when it
  needs a fetch of another subgraph (or of the same one, for an entity). Subgraph-level `@defer` is on the
  [roadmap](../roadmap.md).
- **A `@defer` on a type the router cannot refetch is delivered in the initial payload.** The router
  fetches a deferred field later only from a parent it can address by key (an entity) or from a root
  type. On a value type (one without `@key`), inline or through a named fragment, it removes the
  `@defer` before executing: the fields arrive with their real values in the first payload, as the
  specification lets a server do. Validation and cost see the operation as the client sent it.
- **`@stream`** works on a list below a root field: the subgraph returns the list whole and the router
  streams what it holds, `initialCount` items first. On a root field the router refuses the operation
  with `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED` before any subgraph call, when that `@stream` is active in the selected operation (`if: false`, a false variable, a skipped field or an unselected operation answer normally); streaming from a subgraph is on the
  [roadmap](../roadmap.md).
- **Leaving cancels.** When the client disconnects, or `dispose()` runs past its drain, the operation's
  signal aborts and the router aborts its pending subgraph fetches (the `fetch` of an in-process
  subgraph sees `request.signal` abort).
- Hooks, masking, limits and the router plugin phases apply as for any operation; a subgraph error in a
  deferred part is masked like one in the initial payload.
- An operation with `@defer` and an `Accept` that names neither format is refused with
  `INCREMENTAL_NOT_SUPPORTED` before any subgraph call, as core does; a `@defer` the router removes (a value
  type) does not count.

## Testing

The router works with core's test client, in process and without a socket. The shortest setup hands the
router the subgraphs as apps, so nothing listens on a port at all: see the
[testing recipe](./in-process-subgraphs.md#testing-recipe). To test against a supergraph file and subgraphs
served over HTTP, start each subgraph on a free local port, point the router at it, and stop both at the end:

```ts
import { createGraxia } from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

// The users subgraph, as your service builds it.
const usersGraxia = createGraxia({
	schema: createSubgraphSchema()({
		typeDefs: await Bun.file('users.graphql').text(),
		resolvers: { Query: { me: () => ({ id: 'u1', name: 'Ada' }) } },
	}),
});
const users = Bun.serve({
	hostname: '127.0.0.1',
	port: 0,
	fetch: (request) => usersGraxia.fetch(request),
});
const usersUrl = `http://127.0.0.1:${users.port}/graphql`;

const router = createRouter({
	supergraph,
	subgraphs: { users: { url: usersUrl } },
});
const client = createTestClient(router);

const { data, errors, status } = await client.query('{ me { name } }');
console.log(status, data, errors);

await router.dispose();
await users.stop(true);
await usersGraxia.dispose();
```

## Compatibility

Each change to the router runs Hive's [federation gateway audit](https://github.com/graphql-hive/federation-gateway-audit), The Guild's open test suite for
federation gateways (it is not an official Apollo suite): for each of its suites, a router is built over the
suite's supergraph and answers the suite's queries, and `data` and the presence of errors are compared as the
audit's own runner compares them. The [README](../../README.md#compatibility) gives the version of the audit
and the score.

One rule of the audit goes beyond graphql's own execution, and the router applies it: when a field cannot
be planned at all (the supergraph gives no subgraph that can resolve it), the answer is `data: null` for
the whole response, with the error, not `null` for that field beside the others. See
[errors that null the whole response](./errors.md#errors-that-null-the-whole-response).

The cases the router does not pass:

- **A union whose members differ between subgraphs** (`partial-union-complex`): below a field two subgraphs
  share, the router returns the field of a member that only one of them knows, where the audit expects
  `null`. This is how `@graphql-tools/federation`, which stitches the supergraph, resolves it, and its
  maintainers keep it that way (graxia#222).

## Subscriptions

A subscription is forwarded to the subgraph that owns it over server-sent events or `graphql-transport-ws`, and
the fields of other subgraphs are resolved for each event: see [federated subscriptions](./federated-subscriptions.md).

## MCP

To let an AI agent use the supergraph, [`routerMcp`](./mcp.md) serves it over MCP from `@softistx/graxia-router/mcp`: its tool calls run through the router, and the tools follow a supergraph reload.

## Not yet

These come with the next steps of the [roadmap](../roadmap.md):

- **Retries** of a subgraph call.

Further off, under Later on the [roadmap](../roadmap.md): `@defer` and `@stream` inside a subgraph (its own fields arrive together today; see [`@defer` and `@stream`](#defer-and-stream)).
