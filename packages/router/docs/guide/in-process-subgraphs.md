# In-process subgraphs and composition at start

A subgraph does not have to be another server. `createRouter` takes the subgraphs themselves in
`subgraphs`: apps that live in the router's process, urls, or a mix. It reads the SDL of each one, composes
the supergraph when it starts, and calls an in-process subgraph through its `fetch`, without a socket.

Use it for tests (no port, no supergraph file to keep), for a service that deploys the router and its
subgraphs as one process, and for a router that should compose from its running subgraphs rather than from
a file.

- [Subgraphs in the router's process](#subgraphs-in-the-routers-process)
- [Composition at start, and `ready`](#composition-at-start-and-ready)
- [Urls, and a mix](#urls-and-a-mix)
- [The host context of an app](#the-host-context-of-an-app)
- [Signed calls: `keys`](#signed-calls-keys)
- [Over a supergraph you already have](#over-a-supergraph-you-already-have)
- [Testing recipe](#testing-recipe)
- [What stays the same](#what-stays-the-same)

## Subgraphs in the router's process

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
const reviews = createGraxia({
	schema: createSubgraphSchema()({
		typeDefs: await Bun.file('reviews.graphql').text(),
		resolvers: { Query: { latestReview: () => ({ id: 'r1', body: 'Good.' }) } },
	}),
});

const router = createRouter({ subgraphs: { users, reviews } });
await router.ready;

router.serve({ port: 4000 });
```

The key of each entry is the subgraph's name, as composition and the error messages use it. An entry is an
app, or `{ app }` with its settings:

| Field           | Default                           | Effect                                                                                 |
| --------------- | --------------------------------- | -------------------------------------------------------------------------------------- |
| `app`           | required                          | A graxia instance, or any object with `fetch(request)` that answers GraphQL over HTTP. |
| `path`          | `'/graphql'`                      | The path of the app's GraphQL endpoint: the `path` option the app was created with.    |
| `serverContext` | none                              | The host context each call hands the app; see [below](#the-host-context-of-an-app).    |
| `timeoutMs`     | `subgraphTimeoutMs`, 30 s default | The timeout of one call to this subgraph.                                              |

Each call is a `Request` to `http://graxia.local<path>` handed to `app.fetch`: a JSON `POST`, exactly what
the subgraph would receive over HTTP. The app's whole pipeline runs (its plugins, its limits, its own
masking), so an in-process subgraph behaves as the deployed one does. Nothing listens on `graxia.local`.

The router does not own the apps: `router.dispose()` leaves them running, and you dispose them yourself.

## Composition at start, and `ready`

Without `supergraph`, the router composes one from `subgraphs` when it is created. Composition is
[`composeSupergraph`](../../../federation/docs/guide/composition.md) of `@softistx/graxia-federation/compose`,
so `@theguild/federation-composition` must be installed:

```sh
bun add @theguild/federation-composition
```

The SDL of each subgraph is read with `{ _service { sdl } }`, the query every federation subgraph answers.

`createRouter` still returns at once; the reads and the composition run in the background.
`router.ready` resolves when the supergraph is served, and rejects with a `GraxiaConfigError` when it
cannot be:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const users: { fetch(request: Request): Promise<Response> };
declare const reviews: { fetch(request: Request): Promise<Response> };

const router = createRouter({ subgraphs: { users, reviews } });
try {
	await router.ready;
} catch (error) {
	// The subgraphs do not compose (1 error). …
	console.error(String(error));
	process.exit(1);
}
router.serve({ port: 4000 });
```

Subgraphs that do not compose give the message `formatCompositionErrors` prints: one block per error with
the subgraph, the code, the composer's message and a fix. The errors themselves are the `cause`.

Until `ready` resolves:

- `fetch` and `execute` wait for it, as a graxia instance waits for its plugins' `setup`.
- `schema`, `limits`, `trustedDocuments`, `websocket`, `serve`, `upgrade` and `isUpgrade` cannot wait: they
  throw a `GraxiaConfigError` that says to await `router.ready` first.

When the start failed, `fetch` answers a `500` with `Unexpected error.` and nothing about the cause,
`execute` rejects with the failure, and the failure is reported once to `onUnexpected` (phase `'setup'`),
or to the console outside production when there is none. Options that are wrong on their face (an entry
that is neither an app nor a url, a timeout out of range) are thrown by `createRouter` itself.

## Urls, and a mix

An entry may also be a subgraph called over HTTP, and the two kinds compose together:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const users: { fetch(request: Request): Promise<Response> };

const router = createRouter({
	subgraphs: {
		users,
		reviews: { url: 'http://reviews.internal:4002/graphql', timeoutMs: 2_000 },
		products: {
			url: 'http://products.internal:4003/graphql',
			sdl: await Bun.file('products.graphql').text(),
		},
	},
});
await router.ready;
```

With `sdl`, the subgraph is not asked for it and need not be up when the router starts. Without it, the
router sends `{ _service { sdl } }` to the url; a subgraph that is down then fails `ready`.

## The host context of an app

An app created with a host context (`createGraxia<{ tenant: string }>()(…)`) takes it as the second
argument of `fetch`. The router hands it `serverContext`, the same value on every call:

```ts
import { createGraxia } from '@softistx/graxia';
import { createRouter } from '@softistx/graxia-router';
import type { GraphQLSchema } from 'graphql';

declare const schema: GraphQLSchema;

const users = createGraxia<{ tenant: string }>()({
	schema,
	context: ({ serverContext }) => ({ tenant: serverContext.tenant }),
});

const router = createRouter({
	subgraphs: { users: { app: users, serverContext: { tenant: 'acme' } } },
});
```

It is typed: when the app's host context has required keys, passing the app bare, or `{ app }` without
`serverContext`, or a `serverContext` of another shape, does not compile. `InProcessSubgraph<HostCtx>` is
the type of such an entry, `SubgraphApp<HostCtx>` the type of its app.

The client's request never reaches a subgraph: `serverContext` is a constant of the router, not something
derived from each request. Passing headers to subgraphs is on the [roadmap](../roadmap.md).

## Signed calls: `keys`

A subgraph that uses [`subgraphAuth`](../../../federation/README.md#calls-signed-by-the-router) refuses
what the router did not sign, the SDL read included. Give the router the key:

```ts
import { createGraxia } from '@softistx/graxia';
import { subgraphAuth } from '@softistx/graxia-federation';
import { createRouter } from '@softistx/graxia-router';
import type { GraphQLSchema } from 'graphql';

declare const schema: GraphQLSchema;
const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET'] ?? '' };

const users = createGraxia({
	schema,
	plugins: [subgraphAuth({ name: 'users', keys: { current: key } })],
});

const router = createRouter({ subgraphs: { users }, keys: { current: key } });
await router.ready;
```

With `keys`, every call to every subgraph, in process or over HTTP, carries an
`x-graxia-subgraph-token` header signed for that subgraph's name and that exact body; `{ current, previous }`
signs with `current`. A signed `{ _service { sdl } }` is answered even by a subgraph whose introspection is
off. A key that cannot sign (a secret under 32 bytes) fails `ready`. Without `keys` nothing is signed.

## Over a supergraph you already have

With `supergraph`, nothing is composed and `createRouter` behaves as before: the instance exists when it
returns. An app in `subgraphs` then takes the place of that subgraph's url:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const users: { fetch(request: Request): Promise<Response> };
const supergraph = await Bun.file('supergraph.graphql').text();

// The supergraph as deployed, with the users subgraph served from this process.
const router = createRouter({ supergraph, subgraphs: { users } });
```

The supergraph is trusted as given: the app's SDL is not read, and an `sdl` on a url entry is ignored.

## Testing recipe

A whole federated API in one test process: no port, no supergraph file, nothing to stop but the instances.

```ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createGraxia } from '@softistx/graxia';
import { createTestClient } from '@softistx/graxia/testing';
import { createSubgraphSchema } from '@softistx/graxia-federation';
import { createRouter } from '@softistx/graxia-router';

const LINK =
	'extend schema @link(url: "https://specs.apollo.dev/federation/v2.9", import: ["@key"])';

const users = createGraxia({
	schema: createSubgraphSchema()({
		typeDefs: `${LINK}
			type Query { me: User }
			type User @key(fields: "id") { id: ID! name: String }`,
		resolvers: {
			Query: { me: () => ({ id: 'u1' }) },
			User: { name: () => 'Ada' },
		},
	}),
});
const reviews = createGraxia({
	schema: createSubgraphSchema()({
		typeDefs: `${LINK}
			type Review { body: String }
			type User @key(fields: "id") { id: ID! reviews: [Review!]! }`,
		resolvers: { User: { reviews: () => [{ body: 'Good.' }] } },
	}),
});

const router = createRouter({ subgraphs: { users, reviews } });
const client = createTestClient(router);

beforeAll(() => router.ready);
afterAll(async () => {
	await router.dispose();
	await users.dispose();
	await reviews.dispose();
});

test('a query that crosses both subgraphs', async () => {
	const { data, errors } = await client.query(
		'{ me { name reviews { body } } }',
	);
	expect(errors).toBeUndefined();
	expect(data).toEqual({ me: { name: 'Ada', reviews: [{ body: 'Good.' }] } });
});
```

`await router.ready` in `beforeAll` turns a subgraph that does not compose into one readable failure,
instead of one per test. To test a subgraph that fails, pass an app of your own: any object with a `fetch`
is an app, so `{ fetch: () => new Response('nope') }` is a subgraph that answers garbage, and a `fetch`
that throws is one that is down.

## What stays the same

- **Errors and masking.** A subgraph in process fails as one over HTTP does: `SUBGRAPH_TIMEOUT` past its
  timeout, `SUBGRAPH_BAD_RESPONSE` for an answer that is not GraphQL, `SUBGRAPH_UNAVAILABLE` (`The users
  subgraph could not be reached in process.`) when its `fetch` throws. Production masks them the same way;
  see [errors and masking](./errors.md).
- **The plan.** One `_entities` call per type per tick, mutations in order, no client header forwarded.
- **The edge.** Limits, cost, CSRF, trusted documents and plugins apply once, at the router. The same
  checks run again inside each app, with the app's own options: set the limits of an in-process subgraph
  for the requests the router sends it, not for what clients send.
