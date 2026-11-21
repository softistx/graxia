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

const graxia = createGraxia({
	schema: createSubgraphSchema()({ typeDefs, resolvers }),
	plugins: [
		subgraphAuth({
			name: 'products',
			keys: {
				current: { kid: '2026-11', secret: process.env.SUBGRAPH_SECRET! },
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
- Put the plugin first in `plugins`. It runs before the others (`enforce: 'pre'`).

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

Each is a `401` with `cache-control: no-store`, a code and a `fix`:

| Code                      | When                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUBGRAPH_TOKEN_REQUIRED` | No token, and the request needs one.                                                                                                        |
| `SUBGRAPH_TOKEN_INVALID`  | The token is malformed, signed with an unknown key, for another subgraph or another body, used twice (with `nonces`), or sent with a `GET`. |
| `SUBGRAPH_TOKEN_EXPIRED`  | The signature is good and the token is past its expiry plus the skew.                                                                       |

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

The answer does not say which check failed. To see why in the subgraph's logs, call
`verifySubgraphToken` yourself: its verdict has a `reason`.

The codes are typed: importing `@softistx/graxia-federation` adds them to `GraxiaErrorCodes`, and
`FEDERATION_ERROR_CODES` lists them.

## Sign a call

`@softistx/graxia-router` signs for you. Anything else that calls a protected subgraph (a script that
fetches the SDL for composition, a test, your own gateway) signs with the `./token` subpath, which has
no dependency on the rest of the package:

```ts
import {
	SUBGRAPH_TOKEN_HEADER,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env.SUBGRAPH_SECRET! };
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

| Option       | Default    | Meaning                                                           |
| ------------ | ---------- | ----------------------------------------------------------------- |
| `name`       |            | The subgraph the call goes to.                                    |
| `key`        |            | A key, or a key set (its `current` signs).                        |
| `body`       |            | The request body, as a string or bytes. Or `ws: true`, see below. |
| `ttlSeconds` | `30`       | How long the token lives.                                         |
| `nonce`      | off        | `true` adds a random single-use value; see [Replay](#replay).     |
| `now`        | `Date.now` | The clock, in milliseconds.                                       |

## The token

```text
x-graxia-subgraph-token: v1.<kid>.<exp>.<sig>
x-graxia-subgraph-token: v1.<kid>.<exp>.<nonce>.<sig>     with a nonce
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

const verdict = await verifySubgraphToken(
	request.headers.get(SUBGRAPH_TOKEN_HEADER),
	{ name: 'products', keys, body: await request.clone().text() },
);
if (!verdict.ok) console.warn(verdict.code, verdict.reason);
```

It never throws for a bad token. The verdict is `{ ok: true, kid, exp, nonce? }` or
`{ ok: false, code, reason }`. The signature is checked before the expiry, so only a token that was
once good is reported as expired.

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
		current: { kid: '2026-12', secret: process.env.SUBGRAPH_SECRET_NEXT! },
		previous: { kid: '2026-11', secret: process.env.SUBGRAPH_SECRET! },
	},
});
```

`keys` also takes a list, `[current, previous]`. Two keys cannot share a `kid`.

## Clocks

A token lives 30 seconds, and the subgraph accepts it up to `skewSeconds` (5 by default) past its
expiry, for the difference between two machines' clocks. Raise `skewSeconds` only when the clocks cannot
be kept closer; it lengthens the life of every token by as much.

## Replay

A token is good for one body, for one subgraph, until it expires. Within that time, whoever captured
the request can send it again and get the same answer. Three things bound that:

- Serve the subgraph over TLS, so the request is not captured in the first place.
- Keep the token's life short (the default 30 seconds).
- Give the subgraph a nonce cache, so each token is accepted once:

```ts
import { createMemoryCache } from '@softistx/graxia';

subgraphAuth({ name: 'products', keys, nonces: createMemoryCache() });
```

With `nonces`, the router has to sign with `nonce: true`; a token without a nonce is refused. Each
nonce is kept until its token expires. A subgraph that runs in several processes shares the cache
(`redisCache()` from `@softistx/graxia-redis`), or a token can be used once per process. The cache is
read, then written: two copies of one token that arrive at the same instant can both pass.

## WebSocket

A socket has no body when it opens. The router signs `ws: true` and sends the token in the
`connection_init` payload:

```ts
import {
	SUBGRAPH_TOKEN_PARAM,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const token = await signSubgraphToken({ name: 'products', key, ws: true });
socket.send(
	JSON.stringify({
		type: 'connection_init',
		payload: { [SUBGRAPH_TOKEN_PARAM]: token }, // graxiaSubgraphToken
	}),
);
```

- The token is checked when the socket sends its first operation, and holds for the connection: a
  long-lived subscription is not cut when the token expires.
- A socket without a good token still opens, and each of its operations is refused with an `error`
  message carrying the code (with `protect: 'federation'`, only those asking `_entities` or `_service`).
- A token signed for a body does not open a socket, and a socket token does not sign a request.
- With `nonces`, one token opens one socket.

## Limits

- `subgraphAuth` reads the body once more to hash it, up to `maxBodyBytes` (1 MiB by default, the
  default of `limits.bodyBytes`). A larger signed body is refused with `SUBGRAPH_TOKEN_INVALID`. Raise
  both together.
- `graxia.execute` and the test client go through the same checks as HTTP. With `protect: 'all'` they
  are refused too: pass a signed `headers`, or leave the plugin out of the instance you test in process.
- A `GET` is checked for CSRF before plugins run, so an unsigned `GET` without a CSRF header gets core's
  `403`, not the `401`.
- The token proves the call comes from a holder of the secret. It carries no user: forward the user's
  identity in headers of your own, and trust them only on signed requests.
