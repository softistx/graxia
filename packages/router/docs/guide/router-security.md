# Router security: headers and signed calls

A router stands between the clients and the subgraphs. Two things decide what crosses it:

- **`propagate`** names the headers that cross: the client's request headers a subgraph receives, and the
  subgraphs' response headers the client reads. Nothing crosses unless it is named.
- **`keys`** signs every call the router makes, so a subgraph that uses
  `subgraphAuth` (`node_modules/@softistx/graxia-federation/docs/guide/securing-a-subgraph.md`) answers the router and refuses
  everything else.

- [What a subgraph receives by default](#what-a-subgraph-receives-by-default)
- [Forward request headers: `propagate.headers`](#forward-request-headers-propagateheaders)
- [Send response headers back: `propagate.responseHeaders`](#send-response-headers-back-propagateresponseheaders)
- [One subgraph only: `propagate.perSubgraph`](#one-subgraph-only-propagatepersubgraph)
- [Headers that never cross](#headers-that-never-cross)
- [The request id](#the-request-id)
- [Signed calls: `keys` and `signing`](#signed-calls-keys-and-signing)
- [Refuse direct calls to a subgraph](#refuse-direct-calls-to-a-subgraph)
- [Rotate the key](#rotate-the-key)
- [Plugins and the built-ins](#plugins-and-the-built-ins)
- [Limits](#limits)

## What a subgraph receives by default

Without `propagate`, a call to a subgraph carries three headers, and nothing of the client's request:

| Header         | Value                                                 |
| -------------- | ----------------------------------------------------- |
| `content-type` | `application/json`                                    |
| `accept`       | `application/graphql-response+json, application/json` |
| `x-request-id` | the router's id for the client's request              |

With `keys` it also carries `x-graxia-subgraph-token`. No `authorization`, no `cookie`, no `user-agent`,
no `x-forwarded-for`: a subgraph learns who the client is only from what you name. In the other direction,
no header of a subgraph's response reaches the client, `set-cookie` included.

## Forward request headers: `propagate.headers`

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	propagate: { headers: ['authorization', 'accept-language'] },
});
router.serve({ port: 4000 });
```

Each name is one header, matched without regard to case. There is no wildcard and no pattern: a header you
did not write does not cross. A header the client did not send is not sent to the subgraph either.

Only an operation that arrived as an HTTP request has headers to forward. An operation run with
`router.execute()` has none, so its calls carry the default headers only.

## Send response headers back: `propagate.responseHeaders`

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	propagate: { responseHeaders: ['x-ratelimit-remaining'] },
});
```

An operation can call several subgraphs, so a named header can come back several times. The router appends:
the client reads the values joined with `, `, in the order the subgraphs answered. Name a header here only
when that reading makes sense, or name it for one subgraph with [`perSubgraph`](#one-subgraph-only-propagatepersubgraph).

`set-cookie` follows the same rule, and is never implied: a subgraph sets a cookie on the client only when
`set-cookie` is in the list. Each cookie goes back as its own `set-cookie` header.

Only a call that was answered contributes: a call that failed, timed out, or was answered by a plugin's
`respond` gives no header.

## One subgraph only: `propagate.perSubgraph`

`perSubgraph` adds to the two lists for the subgraph it names; the key is the subgraph's name as composed.

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	propagate: {
		// Every subgraph reads the language.
		headers: ['accept-language'],
		perSubgraph: {
			// Only the accounts subgraph reads the session cookie and sets it.
			accounts: { headers: ['cookie'], responseHeaders: ['set-cookie'] },
		},
	},
});
```

A subgraph named here receives the headers of `propagate.headers` and its own. A name the supergraph does
not have is a `GraxiaConfigError`: thrown by `createRouter` with `supergraph`, and the rejection of
`router.ready` when the router composes its subgraphs.

Send a credential to the subgraphs that check it, not to all of them: a subgraph that receives
`authorization` can use it.

## Headers that never cross

Naming one of these in a list is a `GraxiaConfigError` when the router is created, with the reason in the
message, rather than a header that silently stays behind:

| Direction | Header                                                                                                                                                                   | Why                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| both      | `connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `proxy-connection`, `te`, `trailer`, `transfer-encoding`, `upgrade` (and `expect`, on requests) | hop-by-hop: they belong to one connection      |
| request   | `host`, `content-length`, `content-type`, `content-encoding`, `accept`                                                                                                   | the router sets them on each call              |
| request   | `x-request-id`                                                                                                                                                           | the router sends [its own id](#the-request-id) |
| request   | `x-graxia-subgraph-token`                                                                                                                                                | the router signs its calls itself              |
| response  | `content-length`, `content-type`, `content-encoding`                                                                                                                     | the router sets them on its response           |
| response  | `x-request-id`                                                                                                                                                           | the router answers with its own id             |

A client can also declare a header hop-by-hop for its own request, by naming it in `connection`
(`Connection: close, x-tenant`). The router then leaves that header out for that request, even when the
allow-list names it. A subgraph does the same for its response: a header its own `Connection` header names
is not sent back.

The client's headers are read once, as a snapshot, when the router builds the operation's context: edits a
plugin of yours makes to the request's headers before that (in `onRequest` or your own `onContext`) are forwarded, later ones are not.

## The request id

Every call of an operation carries `x-request-id`: the id the router gave the client's request, which is
also the `x-request-id` of the router's response and the id in its logs. A subgraph that logs it lets you
follow one client request through every subgraph.

The router generates the id, as any graxia instance does; a plugin reads it with
`getRequestId(state)` (`node_modules/@softistx/graxia/docs/guide/http.md#request-id`). An `x-request-id` the client sent
is never trusted: it is not forwarded to a subgraph, and cannot be named in `propagate.headers`.

The SDL read at start (`{ _service { sdl } }`) belongs to no client request and carries no id.

## Signed calls: `keys` and `signing`

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();
const secret = process.env['SUBGRAPH_SECRET'];
if (!secret) throw new Error('SUBGRAPH_SECRET is not set.');

const router = createRouter({
	supergraph,
	keys: { kid: '2026-11', secret },
	// Optional: 30 seconds by default, version 2 (signed headers) by default.
	signing: { ttlSeconds: 10, version: 2 },
});
```

With `keys`, every call to every subgraph, in process or over HTTP, the SDL read at start included,
carries `x-graxia-subgraph-token`:

- **Signed for one subgraph and one body.** The token names the subgraph (the key of its entry in
  `subgraphs`, or its name in the supergraph) and covers the exact bytes of the body sent. It is refused by
  another subgraph and for another body.
- **The headers, too (token v2).** By default (`signing.version: 2`) the token also covers the names and
  the values of every header the call sends (`propagate.headers`, `x-request-id`, `content-type`, a header a
  plugin set) but the hop-by-hop ones, `host`, `content-length`, `accept-encoding` and the token itself. A
  captured call replayed with another `authorization` or `x-user-id`, or without one, is refused by a
  subgraph that takes v2 (a subgraph on an older federation package refuses a v2 token: upgrade the subgraphs first, see
  [Rollout](#rollout-of-signed-headers)). A WebSocket token covers the headers of the upgrade request, the ones the subgraph sees
  (without `content-type`, `accept` and the token). `signing: { version: 1 }` signs the body only,
  for a rollout where the subgraphs are not upgraded yet.
- **A WebSocket token tied to its operation: `signing.bindSocketOperation`.** Off by default. When `true`,
  the token of a `ws` subscription is a v3 token: it also covers a digest of the operation the router
  subscribes with (`query`, `operationName`, `variables`). The subgraph opens that operation only, once, on
  that socket. Without it, a captured WebSocket token opens any operation on a new socket until it expires
  (`nonces` on the subgraph close this too). HTTP and `sse` calls are unchanged. It needs `signing.version: 2`
  (`version: 1` with it is a `GraxiaConfigError`). A subgraph on an older federation package refuses a v3
  token, so follow the [rollout](#rollout-of-bound-sockets).
- **Headers a proxy changes: `signing.skipHeaders`.** A header that a proxy between the router and a
  subgraph rewrites or adds (a `x-forwarded-for`, a `via`) would break the signature of a v2 token. List its
  name in `signing: { skipHeaders: ['x-forwarded-for'] }` and the token does not cover it (default: nothing is
  skipped; names in any case, at most 32). The built-ins `content-type`, `accept`, `x-request-id` and
  `traceparent` are covered unless listed there.
- **The count is checked at start.** A token covers at most 32 headers of at most 128 characters each.
  `createRouter` counts the headers it propagates, plus the four built-ins, minus `skipHeaders`, and throws a
  `GraxiaConfigError` when a call (or a subgraph with its own `perSubgraph` list) is over: see
  [the troubleshooting entry](../troubleshooting.md#the-calls-to-a-subgraph-would-be-signed-over-33-headers-a-v2-token-covers-at-most-32).
- **A nonce in each token.** Every token has its own random nonce, so a subgraph whose `subgraphAuth` has
  `nonces` (`node_modules/@softistx/graxia-federation/docs/guide/securing-a-subgraph.md#replay`) accepts each token once, and a
  captured call cannot be sent again. A subgraph without `nonces` accepts the same tokens.
- **A short life.** A token expires `signing.ttlSeconds` after it was signed, 30 seconds by default. A
  subgraph refuses a token that claims more than its `maxTtlSeconds` (300 by default), so keep the two in
  step when you raise one: a `ttlSeconds` above the subgraph's `maxTtlSeconds` makes that subgraph refuse
  every call. `signing` without `keys` is a `GraxiaConfigError`.
- **Signed again on each attempt.** When a plugin [retries](./router-plugins.md#onsubgrapherror) a call,
  the new attempt carries a new token with a new nonce: a subgraph that already spent the nonce of the
  first attempt accepts the second.
- **A bad key throws at once.** A key that cannot sign (a secret under 32 bytes, an empty `kid`) is a
  `GraxiaConfigError` thrown by `createRouter`.

Without `keys` nothing is signed, and a subgraph behind `subgraphAuth` refuses the router.

## Refuse direct calls to a subgraph

The subgraph's half is `subgraphAuth`, with the same key. Give it a nonce cache so a token works once:

```ts
import { createGraxia, createMemoryCache } from '@softistx/graxia';
import { subgraphAuth } from '@softistx/graxia-federation';
import { createRouter } from '@softistx/graxia-router';
import type { GraphQLSchema } from 'graphql';

declare const schema: GraphQLSchema;
const secret = process.env['SUBGRAPH_SECRET'];
if (!secret) throw new Error('SUBGRAPH_SECRET is not set.');
const key = { kid: '2026-11', secret };

const users = createGraxia({
	schema,
	plugins: [
		subgraphAuth({
			name: 'users',
			keys: { current: key },
			nonces: createMemoryCache(),
		}),
	],
});

const router = createRouter({ subgraphs: { users }, keys: key });
await router.ready;
```

The `name` given to `subgraphAuth` must equal the subgraph's name at the router. A call that does not come
from the router is then answered `401`:

| The call                                                  | `extensions.code`         |
| --------------------------------------------------------- | ------------------------- |
| has no `x-graxia-subgraph-token`                          | `SUBGRAPH_TOKEN_REQUIRED` |
| has a token that is malformed, or signed with another key | `SUBGRAPH_TOKEN_INVALID`  |
| reuses a token of the router with another body            | `SUBGRAPH_TOKEN_INVALID`  |
| sends a call of the router a second time (with `nonces`)  | `SUBGRAPH_TOKEN_INVALID`  |

A client cannot pass a token through the router either: `x-graxia-subgraph-token` is never forwarded, and
the router's own token replaces whatever the call carried.

A subgraph that runs in several processes shares its nonce cache, or a token is accepted once per process:
see Replay (`node_modules/@softistx/graxia-federation/docs/guide/securing-a-subgraph.md#replay`).

## Rotate the key

A subgraph accepts two keys at a time and picks by the token's `kid`; the router signs with one. So the
subgraphs change first, and no request is refused:

1. Give every subgraph the new key as `current` and the old one as `previous`. Deploy. They accept both;
   the router still signs with the old key.
2. Give the router the new key. Deploy. While old and new router processes run side by side, each signs
   with its own key and both are accepted.
3. Remove `previous` from the subgraphs. A call signed with the old key is now refused.

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();
const env = (name: string) => {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set.`);
	return value;
};

// Step 2: the router signs with the new key.
const router = createRouter({
	supergraph,
	keys: {
		current: { kid: '2026-12', secret: env('SUBGRAPH_SECRET_NEXT') },
		previous: { kid: '2026-11', secret: env('SUBGRAPH_SECRET') },
	},
});
```

`keys` takes one key, `{ kid, secret }`, or the key set a subgraph takes, `{ current, previous? }`, so
both sides can read one configuration. The router signs with `current` only; `previous` changes nothing
for it. A router reads its key when it is created: changing the key means starting a new router.

## Plugins and the built-ins

Both features are plugins of the router itself, around each call, at fixed places:

1. **`router:propagate`** runs first, before the `onSubgraphRequest` hook of any plugin, `enforce: 'pre'`
   included. A hook therefore reads the forwarded headers in `headers`, and can remove or change them.
2. Your plugins run, in their order.
3. **`router:sign`** runs last, after every plugin, `enforce: 'post'` included, and sets
   `x-graxia-subgraph-token` over the final body.

So no `onSubgraphRequest` hook reads the token, and one that sets the header is overwritten. A hook that
answers with `respond` ends the stage: nothing is signed, since nothing is sent.

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

/** Forwards the client's credential for queries only. */
export const readOnlyCredential = defineRouterPlugin({
	name: 'read-only-credential',
	onSubgraphRequest({ operationType, headers }) {
		if (operationType === 'mutation') headers.delete('authorization');
	},
});
```

The payload of `onSubgraphRequest` has `body`, the JSON text the call sends and the token covers.

## The supergraph is a trust root

The supergraph decides which URL each subgraph is called at, so whoever can change it decides where the
signed calls, the `keys`-signed tokens and the propagated headers go. Treat its source like a deploy key:

- Read it over https. A `supergraph: { url }` on plain http outside localhost is refused unless
  `allowInsecure: true`, and even then anyone on the path can rewrite it.
- Give a registry its own credentials (`headers: { authorization }`) and keep the url private to the
  deploy; a `{ file }` should be writable only by the deploy.
- `maxBytes` (10 MiB by default) bounds what a url can make the router hold in memory.
- Keep `subgraphs` addresses on a network the router alone reaches, and give the subgraphs
  [`nonces`](#refuse-direct-calls-to-a-subgraph).

See [supergraph and hot reload](./supergraph-and-hot-reload.md).

## Rollout of signed headers

1. Upgrade the subgraphs to a `@softistx/graxia-federation` that takes v2: they accept v1 and v2 tokens.
2. Upgrade the routers: they sign v2 (`signing.version` 2 is the default). Keep `signing: { version: 1 }`
   until every subgraph runs this release: a subgraph on an older federation package refuses a v2 token.
   Behind a proxy that changes a header, add it to `signing.skipHeaders` first.
3. On each subgraph set `signedHeaders: ['authorization', 'x-user-id']` (the headers it trusts) and
   `minTokenVersion: 2`
   (`node_modules/@softistx/graxia-federation/docs/guide/securing-a-subgraph.md#signed-headers-v2`).
   A replay with a forged header is refused only from this step: a subgraph without `signedHeaders` accepts
   it, v2 token or not.

## Rollout of bound sockets

1. Upgrade the subgraphs to a `@softistx/graxia-federation` that takes v3 tokens. They still accept v1 and
   v2 socket tokens.
2. Enable `signing: { bindSocketOperation: true }` on the routers.
3. On each subgraph set `requireBoundSockets: true` so an unbound socket token is refused too.
   Add `nonces` so a bound token opens its socket once: without a nonce cache the same operation can still
   be replayed on a new socket until the token expires.

The default of `bindSocketOperation` (and of `requireBoundSockets`) becomes `true` in a later minor release.

## Limits

- **The URL is not signed, and a v1 token does not cover the headers.** With `signing.version: 1`, or on a
  subgraph without `signedHeaders`, a forwarded `authorization` is not protected: whoever can capture a call
  between the router and a subgraph could send its body and token again with other headers, until the token
  expires. Keep `signing.version` at 2 and set `signedHeaders` on the subgraphs, give them
  [`nonces`](#refuse-direct-calls-to-a-subgraph) so a token works once, and serve subgraphs over TLS.
- **`fetch` wrappers are trusted.** A plugin that replaces what sends a call (`setFetch`) receives the
  signed headers and decides what leaves the process. Plugins are your code.
- **A plugin that replaces the context breaks the calls.** The router finds the client's headers and the
  request id in the state of the operation, through the context of the execution. A plugin that runs the
  operation with a context of its own gets
  [`A subgraph call was made without the context of its operation`](../troubleshooting.md#a-subgraph-call-was-made-without-the-context-of-its-operation-so-the-router-cannot-forward-its-headers-or-run-its-plugins).
- **Response headers are appended, not merged.** There is no rule per header for values that conflict
  across subgraphs.
- **WebSocket calls to subgraphs** come with subscriptions, on the [roadmap](../roadmap.md).
