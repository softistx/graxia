# Troubleshooting

The errors a consumer can hit, headed by the message as it appears. The first part lists the errors a
client reads in a response, by `extensions.code`; the second the `GraxiaConfigError`s `createRouter` throws
when it is called.

With `NODE_ENV=production` a client never sees the three `SUBGRAPH_*` codes: the error is masked
(`Unexpected error.`, `INTERNAL_SERVER_ERROR`, a `correlationId`) and the original reaches `onUnexpected`
as a `SubgraphError` with `code`, `subgraph`, `status` and `cause`. Log it there:

```ts
import { createRouter, SubgraphError } from '@softistx/graxia-router';

const router = createRouter({
	supergraph,
	onUnexpected(error, { correlationId }) {
		if (error instanceof SubgraphError)
			console.error(correlationId, error.code, error.subgraph, error.cause);
		else console.error(correlationId, error);
	},
});
```

## Responses

### The users subgraph could not be reached at http://… (`SUBGRAPH_UNAVAILABLE`)

The connection failed: nothing listens at the url, the name does not resolve, or the connection was
reset. The message names the url the router called; `cause` on the reported error holds Bun's own error.

- Check that the subgraph is running and that the url is reachable from where the router runs (inside a
  container, `localhost` is the container).
- The url comes from the supergraph. To call another one without composing again, override it:

```ts
createRouter({
	supergraph,
	subgraphs: { users: { url: 'http://users.internal:4001/graphql' } },
});
```

### The users subgraph is unavailable: its endpoint answered 503 (`SUBGRAPH_UNAVAILABLE`)

Something answered 502, 503 or 504 with a body that is not a GraphQL response: usually a proxy or a load
balancer in front of a subgraph that is down or starting. `extensions.status` (and `status` on the
`SubgraphError`) holds the status. Fix the subgraph; the router does not retry.

### The users subgraph did not answer within 30000 ms (`SUBGRAPH_TIMEOUT`)

The call, its body included, took longer than the subgraph's timeout, and the router aborted it. The
default is 30 seconds. Make the subgraph faster, or raise the timeout for all subgraphs or for one:

```ts
createRouter({
	supergraph,
	subgraphTimeoutMs: 10_000,
	subgraphs: { reports: { timeoutMs: 60_000 } },
});
```

A mutation that times out may still have run in the subgraph: the router stops waiting, it cannot undo it.

### The users subgraph answered 200 with a body that is not a GraphQL response (`SUBGRAPH_BAD_RESPONSE`)

The body is not JSON, or is JSON without `data` or `errors`. `extensions.status` holds the status.

- A 404 or an HTML page: the url points at the server but not at its GraphQL path. A graxia subgraph
  serves `/graphql` by default.
- A 500 with a text body: the subgraph's server failed before GraphQL ran; read its logs.
- A GraphQL body is read whatever its status: a subgraph that answers `401` with `errors` is not a bad
  response, its errors are forwarded.

### An error of a subgraph has no `extensions.subgraph`

The router adds `extensions.subgraph` to the errors a subgraph returns outside production only, so that
the names of your services stay out of public responses. The error's `code`, `message`, `fix` and `path`
are forwarded in every environment.

### The router does not serve subscriptions yet (`SUBSCRIPTION_NOT_SUPPORTED`)

Subscriptions through the router are on the [roadmap](./roadmap.md). Until then, send the subscription to
the subgraph that owns it.

## `createRouter`

### createRouter needs the supergraph option: the supergraph SDL, as a string

`supergraph` is missing or empty. It takes the SDL itself, not a path: read the file first
(`await Bun.file('supergraph.graphql').text()`).

### The supergraph option is not valid GraphQL SDL: …

The text does not parse; the message ends with graphql's syntax error. A common cause is passing a file
path or a url instead of the SDL.

### The supergraph option is not a supergraph: it has no join\_\_Graph enum naming the subgraphs

The SDL is the schema of one subgraph, or an API schema. The router needs the composed supergraph, with
its `join__*` directives:

```ts
import { composeSupergraph } from '@softistx/graxia-federation/compose';

const composed = await composeSupergraph([
	{ name: 'users', url: 'http://localhost:4001/graphql', typeDefs: usersSdl },
	{
		name: 'reviews',
		url: 'http://localhost:4002/graphql',
		typeDefs: reviewsSdl,
	},
]);
if (!composed.ok) throw new Error(composed.errors[0]?.message);
const router = createRouter({ supergraph: composed.supergraphSdl });
```

### The supergraph cannot be served: …

The SDL parses and names its subgraphs, but the schema cannot be built from it; the message ends with the
reason. Compose it again from the subgraphs rather than editing it by hand.

### The users subgraph has no usable url (""): the router calls subgraphs over http or https

The supergraph was composed without a url for this subgraph, or with one that is not `http:` or `https:`.
Give the url at composition, or in `subgraphs: { users: { url } }`.

### The subgraphs option names "billing", which the supergraph does not have

A key of `subgraphs` is not the name of a subgraph; the message lists the names. They are the `name`s
given at composition, case included.

### subgraphTimeoutMs must be a positive number of milliseconds; got 0

`subgraphTimeoutMs` and `subgraphs.<name>.timeoutMs` take a finite number above zero. There is no way to
turn the timeout off; give a large one to a subgraph that is slow by design.
