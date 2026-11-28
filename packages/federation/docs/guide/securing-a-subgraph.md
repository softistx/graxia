# Securing a subgraph

A subgraph is built to be called by the router. Its `_entities` field returns any entity by key, with
none of the checks the public fields make first, and `_service { sdl }` prints the whole schema. Left
open, anyone who can reach the subgraph can use both.

`subgraphAuth` closes it: the router signs each call with a secret both sides hold, and the subgraph
refuses what is not signed.

## Protect the subgraph

```ts
import { createGraxia } from '@softistx/graxia';
import {
	createSubgraphSchema,
	subgraphAuth,
} from '@softistx/graxia-federation';
import { resolvers, typeDefs } from './schema'; // your SDL and resolvers

const graxia = createGraxia({
	schema: createSubgraphSchema()({ typeDefs, resolvers }),
	plugins: [
		subgraphAuth({
			name: 'products',
			keys: {
				current: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
			},
		}),
	],
});
```

- `name` is the subgraph's name, as the router knows it. A token signed for another subgraph is refused,
  so one subgraph's traffic cannot be replayed against another that shares the secret.
- `keys` holds the key in use (`current`) and, while you rotate, the one before (`previous`). A key is a
  `kid` (any one-line label) and a `secret` of at least 32 bytes, as a string or a `Uint8Array`. Generate
  one with `openssl rand -base64 48`.
- Put the plugin first in `plugins`. It runs before the others (`enforce: 'pre'`), and a later plugin
  cannot replace its refusal: it ends validation with `refuse`, which a validation cache does not
  override.

| Option                    | Type                                       | Default         | Effect                                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                    | `string`                                   | required        | The subgraph's name, one line of 1 to 256 characters. A token signed for another name is refused.                                                                                                                           |
| `keys`                    | `{ current, previous? }` or a list of keys | required        | The keys accepted, picked by the token's `kid`. See [Rotate the key](#rotate-the-key).                                                                                                                                      |
| `protect`                 | `'all'` or `'federation'`                  | `'all'`         | What an unsigned request may do. See [What `protect` refuses](#what-protect-refuses).                                                                                                                                       |
| `skewSeconds`             | `number`, zero or more                     | `5`             | Seconds a token stays accepted past its expiry. See [Clocks](#clocks).                                                                                                                                                      |
| `maxTtlSeconds`           | `number`, above zero                       | `300`           | The longest life a token may still have. One that expires later (past the skew) is refused as invalid.                                                                                                                      |
| `maxConnectionAgeSeconds` | whole number, 1 to 2 147 483               | `maxTtlSeconds` | The longest a WebSocket or an event stream opened with a token stays open. See [WebSocket](#websocket) and [Event streams](#event-streams).                                                                                 |
| `nonces`                  | `KeyValueCache`                            | none            | Makes each token single-use; a token without a nonce is then refused. See [Replay](#replay).                                                                                                                                |
| `signedHeaders`           | `string[]` (header names, up to 32)        | none            | Headers that must be covered by the token when the request carries them. A v1 token, or a v2 one that does not name one, is refused. See [Signed headers](#signed-headers-v2).                                              |
| `minTokenVersion`         | `1` or `2`                                 | `1`             | `2` refuses a v1 token. See [Signed headers](#signed-headers-v2).                                                                                                                                                           |
| `requireBoundSockets`     | `boolean`                                  | `false`         | `true` closes with `4401` a socket whose token is not bound to its operation (a v1 or v2 token). A v3 token is enforced either way. See [A socket token bound to its operation](#a-socket-token-bound-to-its-operation-v3). |
| `maxBodyBytes`            | whole `number`, above zero                 | `1048576`       | The largest body hashed. A larger signed body is refused. Keep it at the instance's `limits.bodyBytes`.                                                                                                                     |
| `onRefused`               | `(call) => void`                           | none            | Told of each refused call, to log or count it; the refusal waits for it. See [See why a call was refused](#see-why-a-call-was-refused).                                                                                     |
| `now`                     | `() => number`                             | `Date.now`      | The clock, in milliseconds. For tests.                                                                                                                                                                                      |

## What `protect` refuses

| `protect`         | An unsigned request                                   | For                                  |
| ----------------- | ----------------------------------------------------- | ------------------------------------ |
| `'all'` (default) | is refused, before its body is read                   | a subgraph only the router calls     |
| `'federation'`    | is answered, unless it asks `_entities` or `_service` | a subgraph that is also a public API |

With `'federation'`, a document is refused when any of its queries selects `_entities` or `_service` at
the root: directly, under an alias, through fragments, behind `@skip`, or in an operation the
`operationName` does not pick.

In both modes a token that is sent and wrong is refused, whatever the request asks.

`_service { sdl }` answers signed calls only, and answers them when `introspection` is off: the
introspection switch covers `__schema` and `__type`, which stay refused. A router reads a production
subgraph's SDL without the subgraph opening its introspection.

## The refusals

Each is a `401` with `cache-control: no-store`, `www-authenticate: GraxiaSubgraph`, a code and a `fix`:

| Code                      | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUBGRAPH_TOKEN_REQUIRED` | No token, and the request needs one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SUBGRAPH_TOKEN_INVALID`  | The token is malformed, signed with an unknown key, for another subgraph or another body, used twice or without a nonce (with `nonces`), sent with a `GET`, over a body larger than `maxBodyBytes`, set to expire later than `maxTtlSeconds` allows, carrying a header listed in `signedHeaders` that the token does not cover ([`The authorization header must be signed`](../troubleshooting.md#the-authorization-header-must-be-signed-sign-the-call-with-a-v2-token-that-covers-it-signsubgraphtokencoverheaders-authorization-headers-or-remove-the-header)), a v1 token under `minTokenVersion: 2` ([`This subgraph takes v2 tokens only`](../troubleshooting.md#this-subgraph-takes-v2-tokens-only-upgrade-the-router-that-signs-the-call-signingversion-2-the-default-or-sign-with-coverheaders)), or headers that cannot be read ([`the headers cannot be read`](../troubleshooting.md#the-headers-cannot-be-read-a-value-or-a-name-is-not-valid-in-an-http-header)). |
| `SUBGRAPH_TOKEN_EXPIRED`  | The signature is good and the token is past its expiry plus the skew, or a socket sends an operation after its age limit (see [WebSocket](#websocket)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

```json
{
	"errors": [
		{
			"message": "This subgraph answers calls signed by its router only.",
			"extensions": {
				"code": "SUBGRAPH_TOKEN_REQUIRED",
				"fix": "Query the router instead of the subgraph; ..."
			}
		}
	]
}
```

The answer does not say which check failed. To see why in the subgraph's logs, pass `onRefused`
(below), or call `verifySubgraphToken` yourself: its verdict has a `reason`.

### See why a call was refused

`onRefused` is called for each refused call with its `code`, a `reason` and the `request`:

```ts
subgraphAuth({
	name: 'products',
	keys,
	onRefused: ({ code, reason, request }) => {
		logger.warn({ code, reason, url: request.url }, 'subgraph call refused');
	},
});
```

The `reason` is for your logs and is never sent to the caller. It is the verifier's reason (or, for the
checks around it, such as a used nonce, a `GET` or a body over `maxBodyBytes`, a short phrase) with
control, non-ASCII and backslash characters escaped as `\u{…}` and cut at 200 characters, so it is safe in a log line. The
callback is awaited before the refusal is answered, so keep it fast and bounded: a callback that never settles holds the 401. A callback that throws or rejects is
ignored: the refusal is answered as usual. It is not called for an event stream that ends at its age
limit, which is not a refusal of a call.

The codes are typed: importing `@softistx/graxia-federation` adds them to `GraxiaErrorCodes`, and
`FEDERATION_ERROR_CODES` lists them.

## Sign a call

`@softistx/graxia-router` signs for you: give `createRouter` the key in its `keys` option, and every call
to every subgraph carries a token, the SDL read at start included (see the router's
signed calls (`node_modules/@softistx/graxia-router/docs/guide/router-security.md#signed-calls-keys-and-signing`)). Each of its
tokens has a nonce, so a subgraph with `nonces` accepts the router's calls. For anything else that calls a protected
subgraph (a script that fetches the SDL for composition, a test, your own gateway), sign with the `./token`
subpath, which has no dependency on the rest of the package:

```ts
import {
	SUBGRAPH_TOKEN_HEADER,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! };
const body = JSON.stringify({ query: '{ _service { sdl } }' });

const response = await fetch('https://products.internal/graphql', {
	method: 'POST',
	headers: {
		'content-type': 'application/json',
		[SUBGRAPH_TOKEN_HEADER]: await signSubgraphToken({
			name: 'products',
			key,
			body,
		}),
	},
	body,
});
```

Sign the exact bytes you send: serialize once, sign that string, send that string. A signed call is a
`POST`; a `GET` has no body for the token to cover and is refused.

`signSubgraphToken` checks the key each time it signs, so a secret that is too short shows at the first
call. To refuse it when your server starts, call `assertSigningKey(key)`: it throws the same
`GraxiaConfigError` (a secret under 32 bytes, a `kid` that is not one line of 1 to 128 characters) without
signing anything. Of a key set it checks `current`, the key that signs.

```ts
import { assertSigningKey } from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET'] ?? '' };
assertSigningKey(key); // throws here, not at the first call
```

| Option       | Default    | Meaning                                                                                                                                     |
| ------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       |            | The subgraph the call goes to.                                                                                                              |
| `key`        |            | A key, or a key set (its `current` signs).                                                                                                  |
| `body`       |            | The request body, as a string or bytes. Or `ws: true`, see below.                                                                           |
| `ttlSeconds` | `30`       | How long the token lives.                                                                                                                   |
| `nonce`      | off        | `true` adds a random single-use value; a string (1 to 64 characters of the base64url alphabet) is used as the nonce. See [Replay](#replay). |
| `now`        | `Date.now` | The clock, in milliseconds.                                                                                                                 |

## The token

```text
x-graxia-subgraph-token: v1.<kid>.<exp>.<sig>
x-graxia-subgraph-token: v1.<kid>.<exp>.<nonce>.<sig>     with a nonce
x-graxia-subgraph-token: v2.<kid>.<exp>.<hdrs>.<sig>       covers headers too
x-graxia-subgraph-token: v2.<kid>.<exp>.<nonce>.<hdrs>.<sig>
graxiaSubgraphToken:     v3.<kid>.<exp>[.<nonce>].<hdrs>.<op>.<sig>   a socket bound to one operation
```

- `kid`: the key id, base64url of its UTF-8 bytes.
- `exp`: the expiry, in unix seconds.
- `nonce`: 1 to 64 characters of the base64url alphabet.
- `sig`: base64url of `HMAC-SHA256(secret, text)`, where `text` is these lines joined by `\n`:

```text
v1
<kid, as written in the key>
<subgraph name>
<exp>
<base64url of SHA-256(body)>      or the two letters ws, for a WebSocket
<nonce>                           only when the token has one
```

A v2 token starts with `v2`, adds the segment `hdrs` (see [Signed headers](#signed-headers-v2)) and signs
two more lines after the nonce: the covered names joined by `,` (an empty line for none) and the base64url
SHA-256 of `name:value\n` for each covered name in sorted order, `value` being the header's value or
`\u0000absent` when the request has no such header. `hdrs` is the base64url of the names, lower case, sorted,
without duplicates and joined by `,`, or `-` when the list is empty, so a v2 token has 5 segments (6 with a
nonce) and a v1 token 4 (5). A v3 token (WebSocket only) has the subject `ws`, adds the segment `op`
(see [A socket token bound to its operation](#a-socket-token-bound-to-its-operation-v3)) after `hdrs`,
starts with `v3` and signs one more last line, `op`: 6 segments, 7 with a nonce. A token is read up to 6144
characters: the longest token (32 names of 128 characters) is about 5 850.

It is made with Web Crypto (`crypto.subtle`), and the signature is compared in constant time. Any
language with an HMAC can produce it.

## Check a token yourself

`verifySubgraphToken` is what the plugin runs. Use it in a server that is not graxia, or to log why a
token failed:

```ts
import {
	SUBGRAPH_TOKEN_HEADER,
	verifySubgraphToken,
} from '@softistx/graxia-federation/token';

const keys = {
	current: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
};

async function isFromTheRouter(request: Request): Promise<boolean> {
	const verdict = await verifySubgraphToken(
		request.headers.get(SUBGRAPH_TOKEN_HEADER),
		{ name: 'products', keys, body: await request.clone().text() },
	);
	if (!verdict.ok) console.warn(verdict.code, verdict.reason);
	return verdict.ok;
}
```

It takes `skewSeconds`, `maxTtlSeconds` and `now` as the plugin does, and `ws: true` in place of `body`
for a socket's token.

For a v2 token pass the request's headers too (`headers`, a `Headers` or a record), so the covered values
are read from them:

```ts
await verifySubgraphToken(token, {
	name: 'products',
	keys,
	body,
	headers: request.headers,
});
```

It never throws for a bad token. The verdict is `{ ok: true, kid, exp, nonce?, version, headers, operation? }`
(`version` is 1, 2 or 3, `headers` the covered names, empty for v1, `operation` the digest a v3 token is
bound to) or
`{ ok: false, code, reason }`. The signature is checked before the expiry, so only a token that was
once good is reported as expired.

A v3 token carries the digest of one operation. Compare it with `operationDigest` of the params you are
about to run, and let it open that one operation only:

```ts
import {
	operationDigest,
	verifySubgraphToken,
} from '@softistx/graxia-federation/token';

const verdict = await verifySubgraphToken(
	connectionParams['graxiaSubgraphToken'],
	{
		name: 'products',
		keys,
		ws: true,
		headers: upgradeRequest.headers,
	},
);
const params = { query, operationName, variables }; // the subscribe message's payload
if (
	!verdict.ok ||
	(verdict.operation !== undefined &&
		verdict.operation !== (await operationDigest(params)))
) {
	// refuse the operation (and any second one on this socket)
}
```

## Rotate the key

Two keys are accepted at a time, picked by the token's `kid`, so no request is refused during a change:

1. Add the new key to every subgraph as `current`, and move the old one to `previous`. Deploy. Subgraphs
   now accept both.
2. Give the router the new key. Deploy. It signs with the new one.
3. Remove `previous` from the subgraphs.

```ts
subgraphAuth({
	name: 'products',
	keys: {
		current: { kid: '2026-12', secret: process.env['SUBGRAPH_SECRET_NEXT']! },
		previous: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
	},
});
```

`keys` also takes a list, `[current, previous]`. Two keys cannot share a `kid`.

## Clocks

A token lives 30 seconds, and the subgraph accepts it up to `skewSeconds` (5 by default) past its
expiry, for the difference between two machines' clocks. Raise `skewSeconds` only when the clocks cannot
be kept closer; it lengthens the life of every token by as much.

A subgraph also refuses a token that would live too long: one whose expiry is more than
`maxTtlSeconds` (300 by default) plus the skew away is `SUBGRAPH_TOKEN_INVALID`, so a caller cannot
sign a token good for days. Lower it to the `ttlSeconds` your router signs with for the tightest
bound.

## Replay

A token is good for one body, for one subgraph, until it expires. Within that time, whoever captured
the request can send it again and get the same answer.

A v1 token covers the body only. The request's headers and its URL are not signed: a captured token can
be sent again with the same body and other headers. A v2 token also covers the headers it names (see
[Signed headers](#signed-headers-v2)): replayed with another `authorization` or `x-user-id`, it is
refused. The URL is still not signed. Turn nonces on too, so a captured token cannot be sent a second time.

Three things bound a replay:

- Serve the subgraph over TLS, so the request is not captured in the first place.
- Keep the token's life short (the default 30 seconds).
- Give the subgraph a nonce cache, so each token is accepted once:

```ts
import { createMemoryCache } from '@softistx/graxia';
import { subgraphAuth } from '@softistx/graxia-federation';

const keys = {
	current: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
};

subgraphAuth({ name: 'products', keys, nonces: createMemoryCache() });
```

With `nonces`, a token without a nonce is refused: `@softistx/graxia-router` puts one in each token, and
your own caller signs with `nonce: true`. Each
nonce is kept until its token expires. A subgraph that runs in several processes shares the cache
(`redisCache()` from `@softistx/graxia-redis`), or a token can be used once per process. The nonce is
spent with the cache's atomic `add` (set if absent; `createMemoryCache` and `redisCache` both have it), so two copies of
one token that arrive at the same instant cannot both pass: one is accepted, the other refused. A custom cache
without `add` falls back to a read then a write, which is not atomic: pass a cache that implements `add`. When the
cache cannot be read, the call is not answered (a `500`): the check fails closed.

## Signed headers (v2)

A v2 token signs the names of some headers and their values, so a captured call replayed within its
life with a forged `authorization` or `x-user-id` fails, and so does one with a covered header stripped.
Headers the token does not name stay free (a proxy may add `x-forwarded-for`).

```ts
// schematic: `key`, `body` and `headers` come from the call you sign
import { signSubgraphToken } from '@softistx/graxia-federation/token';

const token = await signSubgraphToken({
	name: 'products',
	key,
	body,
	headers, // the headers of the call, as sent
	coverHeaders: ['authorization', 'x-user-id'], // gives a v2 token
});
```

`coverHeaders` takes up to 32 names of at most 128 characters; without it the token is v1. An empty list
is a v2 token that covers none. A list without `headers` is a `GraxiaConfigError`.
`@softistx/graxia-router` signs v2 and covers every header it sends but the hop-by-hop ones, `host`,
`content-length`, `accept-encoding` and the token itself (`signing.version`, 2 by default).

On the subgraph, two options turn it into a rule:

```ts
subgraphAuth({
	name: 'products',
	keys,
	// A request with one of these needs a token that covers it:
	signedHeaders: ['authorization', 'x-user-id'],
	// Once every router signs v2: refuse v1 tokens.
	minTokenVersion: 2,
});
```

- `signedHeaders`: when the request carries one of them, a v1 token, or a v2 token that does not name it, is
  refused with `SUBGRAPH_TOKEN_INVALID`, and the `fix` names the header. A request without the header is
  not affected. Names in any case.
- `minTokenVersion: 2` refuses every v1 token, `signedHeaders` or not.
- Both apply to a WebSocket too: the token of a socket is checked at `connection_init` against the headers
  of its upgrade request (`signedHeaders` and the covered list, as for a request), and `minTokenVersion: 2`
  refuses a v1 socket token with `4401`. A forged `x-user-id` on the upgrade does not match the headers the
  token covers and closes the socket. See [WebSocket](#websocket).

**What is compared.** The binding covers the params as `subgraphAuth`'s `onParams` (`enforce: 'pre'`) sees
them. A later `onParams` plugin of the host that rewrites the query (from client `extensions`, for example)
runs after the check and defeats it: keep such rewriting out of a bound subgraph. A custom verifier that
calls `verifySubgraphToken({ ws: true })` itself gets the digest in `verdict.operation` and must compare it
with `operationDigest(params)` and enforce one operation per socket; `subgraphAuth` does both.

**Rollout, in this order**: 1. upgrade the subgraphs (they accept v1 and v2); 2. upgrade the routers
(they sign v2); 3. set `signedHeaders` and `minTokenVersion: 2` on the subgraphs. A router can stay on v1
meanwhile with `signing: { version: 1 }`.

## WebSocket

A socket has no body when it opens. The router signs `ws: true` and sends the token in the
`connection_init` payload. A v2 token covers the headers of the upgrade request (`headers`,
`coverHeaders`), and the subgraph checks them against the headers it received on the upgrade:

```ts
import {
	SUBGRAPH_TOKEN_PARAM,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! };
const socket = new WebSocket(
	'wss://products.internal/graphql',
	'graphql-transport-ws',
);

const upgrade = new Headers({ authorization: 'Bearer …', 'x-user-id': 'u1' }); // the headers the upgrade sends
const token = await signSubgraphToken({
	name: 'products',
	key,
	ws: true,
	headers: upgrade,
	coverHeaders: ['authorization', 'x-user-id'],
});
await new Promise((resolve) => socket.addEventListener('open', resolve));
socket.send(
	JSON.stringify({
		type: 'connection_init',
		payload: { [SUBGRAPH_TOKEN_PARAM]: token }, // graxiaSubgraphToken
	}),
);
```

- The token is checked at `connection_init`, before the acknowledgement (it uses the `onConnect` plugin hook,
  so it needs `@softistx/graxia` 0.18 or later). A wrong token, or none under `protect: 'all'`, closes the
  socket with `4401` `Unauthorized`: the client never gets a `connection_ack` and its operations never run.
  The verification is the HTTP one (signature, name, key, expiry with the skew, a nonce spent once in the
  `nonces` cache); the result holds for the connection, within the age limit below, so the nonce is not
  spent again by the first operation.
- **A socket does not live for ever.** From `connection_init`, the socket lives for
  `maxConnectionAgeSeconds` (`maxTtlSeconds`, 300 s, by default), whatever its token's expiry: the token's
  expiry gates the acceptance of the connection, not its life, so a router that signs 30-second tokens keeps
  its subscriptions open. Then subgraphAuth closes it with `4403` and the reason "The connection outlived
  its subgraph token: reconnect with a new one.", subscriptions included, and an operation that still
  arrives past that moment is refused with `SUBGRAPH_TOKEN_EXPIRED`. `@softistx/graxia-router` reopens a
  subscription it holds on that close: it signs a new token, opens a new socket and subscribes the same
  operation, so its client sees no end (events published between the close and the new acknowledgement are
  missed; see the router's "Federated subscriptions" guide). Any other client reconnects with a new token
  itself. Raise `maxConnectionAgeSeconds` (and `maxTtlSeconds`) for sockets that must live longer. The
  timer is cleared when the socket closes.
- A socket refused at `connection_init` is closed, so there is no `error` message to carry the code: it
  reads `4401` and, on the subgraph's side, `onRefused` (called once, with the escaped `reason`). Reconnect
  with a new token.
- With `protect: 'federation'` a socket with no token still opens and only its operations asking `_entities`
  or `_service` are refused with an `error` message carrying `SUBGRAPH_TOKEN_REQUIRED`; a token that is sent
  and wrong closes the socket with `4401` in both modes.
- A socket whose upgrade carries a header listed in `signedHeaders` needs a v2 token that covers it, and the
  value must be the one the token signed: otherwise it closes with `4401` and the `fix` names the header.
- A token signed for a body does not open a socket, and a socket token does not sign a request.
- With `nonces`, one token opens one socket.
- A v1 or v2 socket token is not tied to an operation: it opens any number of them on its socket (see
  below to bind it).

### A socket token bound to its operation (v3)

The router opens one socket per subscription. A v3 token ties the socket to that one subscription, so a
captured token opens nothing else. Sign it with `operation` (the `subscribe` message's `query`,
`operationName` and `variables`) and `coverHeaders`:

```ts
const token = await signSubgraphToken({
	name: 'products',
	key,
	ws: true,
	nonce: true,
	operation: { query, operationName, variables },
	headers: upgrade,
	coverHeaders: ['authorization', 'x-user-id'],
});
```

The token holds `op`, the SHA-256 of the operation in a canonical form, as 43 characters of base64url:
`operationDigest(params)` (from `@softistx/graxia-federation/token`) hashes the JSON of `operationName`
(`null` when absent), `query` (`''` when absent) and `variables` (`{}` when absent or null) with the keys
sorted at every level and no whitespace; `extensions` and `documentId` are left out (trusted documents
replace the `documentId` with its `query` first). The signature is checked at `connection_init` as for any
socket; `op` is compared when the operation arrives, against the params `onParams` sees. Then:

- an operation whose digest differs is refused with `SUBGRAPH_TOKEN_INVALID` (reason "the operation differs
  from the one the token was signed for");
- a second operation on the socket, even the same one, is refused with `SUBGRAPH_TOKEN_INVALID` (reason
  "the socket's token was already used for an operation");
- a v3 token is not valid over HTTP, and it needs `coverHeaders` (an empty list is fine).

`subgraphAuth({ requireBoundSockets: true })` also closes with `4401` a socket whose token is v1 or v2. It
is off by default, so routers that do not bind yet keep working; a later minor will turn it on by default.

**Replay.** Over the same socket a second operation is refused. A captured token on a new socket opens only
its own operation; with `nonces` it opens nothing, since the nonce was spent. Without a nonce cache the same
operation can be replayed on a new socket until the token expires (`maxTtlSeconds`): keep `nonces` on.

**Rollout, in this order**: 1. upgrade the subgraphs to a `@softistx/graxia-federation` that reads v3 (an
older one refuses any token it does not know with `SUBGRAPH_TOKEN_INVALID`); 2. enable
`signing.bindSocketOperation` on the routers; 3. set `requireBoundSockets: true` on the subgraphs.

## Event streams

A subscription over `text/event-stream` (a signed `POST` asking for it) has the same age limit as a socket,
`maxConnectionAgeSeconds`, counted from when the subscription opens. At that moment `subgraphAuth` ends the
stream with a last `next` event whose `errors` hold one error with the code `SUBGRAPH_TOKEN_EXPIRED`
(message "The subgraph token has expired.", the same code and wording as an operation refused past a
socket's limit), then the `complete` event, and closes it.

- `@softistx/graxia-router` recognises that error: it signs a new token, reopens the subscription and its
  client sees no end, as for a socket closed with `4403` (events published between the two are missed; see
  the router's "Federated subscriptions" guide). A plain `complete`, without the coded error, is a real end
  and is not reopened.
- The code ends a stream only when the stream reached its age: the router treats it as that end only when the coded event is followed by `complete`; a coded error followed by more events is passed on to the client.
- Any other client sees the coded error and resubscribes with a new token.
- An unsigned stream (`protect: 'federation'`) is not bounded.

## Limits

- `subgraphAuth` reads the body once more to hash it, up to `maxBodyBytes` (1 MiB by default, the
  default of `limits.bodyBytes`). A larger signed body is refused with `SUBGRAPH_TOKEN_INVALID`. Raise
  both together.
- `graxia.execute` and the test client go through the same checks as HTTP. With `protect: 'all'` they
  are refused too. The simplest is to leave the plugin out of the instance you test in process. To keep
  it, sign the body `execute` builds, which is `JSON.stringify` of `query`, then `variables`, then
  `operationName`, each only when given, with the document passed as a string (`graxia` is the instance
  of the first example):

  ```ts
  import {
  	SUBGRAPH_TOKEN_HEADER,
  	signSubgraphToken,
  } from '@softistx/graxia-federation/token';

  const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! };
  const document = 'query Product($id: ID!) { product(id: $id) { name } }';
  const variables = { id: '1' };

  const body = JSON.stringify({ query: document, variables });
  const result = await graxia.execute({
  	document,
  	variables,
  	headers: {
  		[SUBGRAPH_TOKEN_HEADER]: await signSubgraphToken({
  			name: 'products',
  			key,
  			body,
  		}),
  	},
  });
  ```
- A `GET` is checked for CSRF before plugins run, so an unsigned `GET` without a CSRF header gets core's
  `403`, not the `401`.
- The token proves the call comes from a holder of the secret, for this body. It carries no user, and
  a v1 token does not cover the headers or the URL, a v2 one covers the headers it names: see
  [Signed headers](#signed-headers-v2) and [Replay](#replay) before forwarding a user's identity.
- A socket without a good token is not closed: each of its operations is refused.
