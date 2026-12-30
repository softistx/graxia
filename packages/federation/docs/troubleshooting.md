# Troubleshooting

The errors a consumer can hit, headed by the message as it appears. Unless an entry says otherwise, they
are `GraxiaConfigError`s thrown by `createSubgraphSchema` when the schema is built; a message about the SDL starts with `file:line:column`
(see [Errors](./guide/subgraph.md#errors)). The errors of `composeSupergraph` are under [Composition](#composition).

## The type definitions have no federation @link

The SDL has no `@link` to `https://specs.apollo.dev/federation/v2.x`. Federation v1 schemas, which apply
`@key` without a link, are not supported. Add the link with the directives you use:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
```

## Unknown federation version "v2.x" in @link

The url names a version this package does not define, or does not end with the version (a trailing
slash, a missing `/v2.x`). It knows `v2.0` to `v2.9`; link one of them, or upgrade the package when it
gains the version you need.

## A subgraph links the federation specification once

Two `@link`s name the federation specification (often one per file). Keep one and merge the imports:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
```

## "@interfaceObject" needs federation v2.3 or later, and this @link asks for v2.0

An import (or, worded `@name needs federation ...`, an applied directive) arrived in a later version
than the one in the url. Raise the version:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.3"
		import: ["@key", "@interfaceObject"]
	)
```

## "key" is not part of federation v2.x

An import names something no version has. A directive is imported with its `@` (`"@key"`), a type
without (`"FieldSet"`). The message lists what the version has.

## "@shareable" and "@key" are both imported as "@x"

Two imports were renamed to the same name. Give each its own `as:`.

## An @link import is a string such as "@key", or an object such as { name: "@key", as: "@primaryKey" }

An entry of `import:` is neither. Check for a number, an enum value without quotes, or an object
without `name`.

## The "as" of the directive "@key" must be a directive name starting with "@"

A renamed import must keep its kind: `{ name: "@key", as: "@primaryKey" }` for a directive,
`{ name: "FieldSet", as: "Fields" }` for a type (the message then says `must be a type name without "@"`).

## The "as" of the federation @link must be a GraphQL name

The link's own `as:` becomes the prefix of what is not imported (`fed__shareable`), so it must be a
valid name: letters, digits and `_`, not starting with a digit.

## @shareable is not imported by the federation @link

The SDL applies a federation directive by its plain name, and the link does not import it. Import it, or
use the prefixed name:

```graphql
extend schema
	@link(
		url: "https://specs.apollo.dev/federation/v2.9"
		import: ["@key", "@shareable"]
	)
# or
type Product @key(fields: "id") {
	name: String @federation__shareable
}
```

## @composeDirective(name: "@audited") names a directive the type definitions do not declare

`@composeDirective` keeps one of your directives in the supergraph; the subgraph must declare it and
link its specification:

```graphql
extend schema
	@link(url: "https://example.org/audit/v1.0", import: ["@audited"])
	@composeDirective(name: "@audited")

directive @audited(by: String) on FIELD_DEFINITION
```

## @composeDirective takes the name of a directive with its "@"

Write `@composeDirective(name: "@audited")`, not `name: "audited"`.

## products.graphql:3:1: Syntax Error: ...

graphql could not parse the SDL at that position. For a bare string the file is `typeDefs` (or
`typeDefs[1]` for the second entry of an array); pass `new Source(sdl, 'products.graphql')` to get the
file name.

## Invalid type definitions: Unknown directive "@x"

From graxia's `createSchema`: the SDL applies a directive nothing declares. For a directive of your own,
add its `directive @x on ...` definition. This message has no position; search the SDL for `@x`.

## Invalid type definitions: Cannot extend type "Date" because it is not defined

`extend scalar Date` needs a `scalar Date` in the same subgraph document. Extensions of the other kinds
(`extend type`, `extend interface`, `extend union`, `extend enum`, `extend input`) may stand alone.

## Product is an entity of this subgraph (its @key is resolvable) and has no reference resolver

`Product` has a `@key`, so the router may ask this subgraph for it, and nothing says how to load it.
Add a reference resolver:

```ts
resolvers: {
	Product: {
		__resolveReference: (reference, ctx) => ctx.products.byId(reference.id),
	},
}
```

If this subgraph only points at `Product` and never resolves it, say so on the key:

```graphql
type Product @key(fields: "id", resolvable: false) {
	id: ID!
}
```

## Resolver Review.__resolveReference is defined but Review is not an entity of this subgraph

The resolvers give `__resolveReference` (or `__resolveReferences`) for a type that has no resolvable
`@key` in the SDL: the type is missing, has no `@key`, or all its keys are `resolvable: false`. Add the
key, or remove the resolver.

## Product defines both __resolveReference and __resolveReferences

A type is resolved per item or per batch, not both. Keep `__resolveReferences` to load a type in one
call, `__resolveReference` otherwise. The two may come from different maps of a `resolvers` array.

## Resolver Product.__resolveReference is defined more than once

Two maps of the `resolvers` array give the same reference resolver, as for any field. Keep one.

## Resolver Product.__resolveReference must be a function

The value under `__resolveReference` or `__resolveReferences` is not a function.

## @key(fields: "sku") names the field "sku", which Product does not have

The key selects a field the type does not declare in this subgraph (in a nested selection, the type of
the outer field). Fix the name, or declare the field, with `@external` when another subgraph resolves
it:

```graphql
type Product @key(fields: "sku") {
	sku: String! @external
}
```

## @key(fields: "id {") on Product is not a valid selection of fields

`fields` is a selection without its outer braces: field names separated by spaces, with braces for the
fields of a nested object, such as `"id"` or `"id organization { id }"`. An empty string is refused too.
`... is not a list of fields` is the same error for a fragment in the selection.

## @key on Product takes the key's fields as a string

Write `@key(fields: "id")`; `fields: id` or `fields: ["id"]` is not a string.

## "Review" is not an entity of this subgraph, so _entities cannot resolve its representation

A request-time error (`BAD_USER_INPUT`), at the index of the representation. The router sent a
`__typename` that is not a member of `_Entity` here: the supergraph was composed from another version of
this subgraph's SDL, or the type's keys are all `resolvable: false`. Compose again from the current
`_service { sdl }`. `A representation needs a "__typename" naming the entity type to resolve.` is the
same error for a representation without one.

## A representation (_Any) is an object with a "__typename" and the fields of a key

A request-time error: a value of `representations` is not an object. Send
`{ "__typename": "Product", "id": "1" }`.

## Product.__resolveReferences must return an array with one result per reference

Reported to `onUnexpected` (the client reads `Unexpected error.` on each item of that type). The batched
resolver returned something other than an array, or an array of another length. Return one result per
reference, in the order of the references, with `null` for the entities that do not exist:

```ts
__resolveReferences: async (references, ctx) => {
	const byId = new Map((await ctx.products.byIds(references.map((r) => r.id))).map((p) => [p.id, p]));
	return references.map((r) => byId.get(r.id) ?? null);
},
```

## The reference resolver of Product must return an object or null for each representation

Reported to `onUnexpected`. A reference resolver returned a string, a number or a boolean. Return the
entity as an object, or `null`.

## The reference resolver of the interface Media returned a value whose type is not an object type implementing Media

Reported to `onUnexpected`. For an entity interface, the returned value must be of an implementing type:
give it a `__typename`, or write `Media.__resolveType`.

## Property 'id' does not exist on type '{ __typename: "Product"; } & ...' (TypeScript)

The `reference` of a typed reference resolver (graphql-codegen with `federation: true`, or `entity`)
holds the fields of one `@key`. Two causes:

- The field is in no key of the entity. Add it to the `@key` in the SDL and regenerate, or to the `Key`
  of `entity<Ctx>()<Row, Key>`.
- The entity has several keys, so the reference is a union. Narrow it first:

```ts
__resolveReference: (reference, ctx) =>
	'id' in reference
		? ctx.products.byId(reference.id)
		: ctx.products.bySku(reference.sku),
```

## Object literal may only specify known properties, and '__resolveReferences' does not exist (TypeScript)

The same entry covers the other wording TypeScript gives it (TS2561):
`Object literal may only specify known properties, but '__resolveReferences' does not exist in type 'ProductResolvers<…>'. Did you mean to write '__resolveReference'?`

Either a map declared apart from the call is typed with codegen's `Resolvers`, which has
`__resolveReference` only: type it with `SubgraphResolvers<Ctx, Resolvers>`
(`createSubgraphSchema<Ctx, Resolvers>()` does it for a map written in the call). Or the type is not an
entity in the generated types: it has no `@key`, or all its keys are `resolvable: false`. See
[Typed entities](./guide/typed-entities.md).

## Type 'undefined' is not assignable to type 'ReferenceResult<…>' (TypeScript)

A batch typed from graphql-codegen takes, per item, what codegen gives `__resolveReference`: the entity,
`null`, an `Error`, or a promise of one. `undefined` is not one of them, and `Map.get` and `Array.find`
return it. End with `?? null`:

```ts
__resolveReferences: async (references, ctx) => {
	const byId = await ctx.products.mapByIds(references.map((r) => r.id));
	return references.map((reference) => byId.get(reference.id) ?? null);
},
```

The loose map and `entity` accept `undefined`.

## Property ''createSchema<Ctx>: these resolvers expect another context (see expected)'' is missing (TypeScript)

The typed map given to `createSubgraphSchema<Ctx, R>()` was written or generated for a context that
`Ctx` does not satisfy. `expected` in the message is the context its resolvers ask for: the field
resolvers, or `__resolveReference` and `__resolveReferences`. Point codegen's `contextType` at the
context type you give `createSubgraphSchema`, and wrap with the same one
(`SubgraphResolvers<AppContext, Resolvers>`, not another context).

A `SubgraphResolvers<Other, Resolvers>` value given to `createSubgraphSchema<AppContext, Resolvers>()`
is refused with a plain assignability error instead (`Types of parameters 'ctx' and 'ctx' are
incompatible … Property '…' is missing in type 'AppContext'`), not with the `createSchema<Ctx>`
property. The fix is the same.

## Type '"idd"' does not satisfy the constraint 'EntityKey<ProductRow>' (TypeScript)

The second type argument of `entity<Ctx>()<Row, Key>` names the fields of the entity's `@key`s, and
each must be a field of `Row`: `'id'`, `['sku', 'package']` for a key on two fields, a union for
several keys. An empty tuple is refused too.

## This subgraph answers calls signed by its router only.

A `401` with the code `SUBGRAPH_TOKEN_REQUIRED`, from `subgraphAuth`: the request has no
`x-graxia-subgraph-token` header (over a WebSocket, no `graxiaSubgraphToken` in the `connection_init`
payload). With `protect: 'all'` every unsigned request gets it; with `protect: 'federation'`, only a
document that selects `_entities` or `_service`. Over a WebSocket, `protect: 'all'` refuses at
`connection_init`: the socket closes with `4401` `Unauthorized` and no `connection_ack`, so a client sees a
close code, not an error message (the subgraph's `onRefused` hears the code and the reason).

Query the router instead. A script or a test that has to call the subgraph signs its call:

```ts
import {
	SUBGRAPH_TOKEN_HEADER,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';

const key = { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! };
const body = JSON.stringify({ query: '{ _service { sdl } }' });
const token = await signSubgraphToken({ name: 'products', key, body });
await fetch('https://products.internal/graphql', {
	method: 'POST',
	headers: {
		'content-type': 'application/json',
		[SUBGRAPH_TOKEN_HEADER]: token,
	},
	body,
});
```

`graxia.execute` and the test client get it too under `protect: 'all'`: build the instance under test
without the plugin, or sign the body `execute` builds (the
[guide](./guide/securing-a-subgraph.md#limits) has the snippet).

## The subgraph token is not valid.

A `401` with the code `SUBGRAPH_TOKEN_INVALID`. The answer does not say which check failed; the `fix`
narrows it in four cases (a `GET`, a body over `maxBodyBytes`, a missing nonce, a token used twice).
Otherwise, check in this order:

- **The body.** The token covers the exact bytes sent. Serialize the body once, sign that string and
  send that string; a client that re-serializes the JSON changes it.
- **The name.** `signSubgraphToken({ name })` must equal the subgraph's `subgraphAuth({ name })`.
- **The key.** The token's `kid` must be one of the subgraph's `keys`, with the same secret. During a
  rotation, add the new key to the subgraphs before the router signs with it.
- **The transport.** A WebSocket takes a token signed with `ws: true`; a request takes one signed with
  its `body`.
- **The headers.** With `signedHeaders` or `minTokenVersion: 2` the `fix` names the cause: see the two
  entries below.
- **The life.** A token signed with a `ttlSeconds` above the subgraph's `maxTtlSeconds` (300 by
  default) is refused until it is within that life. Sign with a shorter `ttlSeconds`, or raise
  `maxTtlSeconds`. A router whose clock runs far ahead of the subgraph's gives this too.

To read the reason on the subgraph's side, pass `onRefused` to `subgraphAuth` (see [See why a call was refused](./guide/securing-a-subgraph.md#see-why-a-call-was-refused)), or check a token yourself:

```ts
import { verifySubgraphToken } from '@softistx/graxia-federation/token';

const keys = {
	current: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
};

/** `token` is the header's value, `body` the request body as text. */
async function why(token: string | null, body: string) {
	const verdict = await verifySubgraphToken(token, {
		name: 'products',
		keys,
		body,
	});
	if (!verdict.ok) console.warn(verdict.reason); // "the signature does not match", 'no key has the kid "2026-10"'
}
```

## The authorization header must be signed: sign the call with a v2 token that covers it (signSubgraphToken({ coverHeaders: ['authorization'], headers })), or remove the header.

A `401` with the code `SUBGRAPH_TOKEN_INVALID` (the header's name is the one in the message). The subgraph
has `signedHeaders: ['authorization']`, the request carries that header, and its token is a v1 token or a v2
token that does not name it. Sign with a v2 token that covers it:
`signSubgraphToken({ ..., headers, coverHeaders: ['authorization'] })`, or upgrade the router (`signing.version`
is 2 by default), or take the header out of `signedHeaders` while a rollout is under way. A token that covers
it but whose value differs from the one signed is the plain "The subgraph token is not valid.".

## This subgraph takes v2 tokens only: upgrade the router that signs the call (signing.version 2, the default) or sign with coverHeaders.

A `401` with the code `SUBGRAPH_TOKEN_INVALID`: the subgraph has `minTokenVersion: 2` and the token is v1.
Upgrade the router that signs it (`@softistx/graxia-router` signs v2 by default; a `signing: { version: 1 }`
keeps v1), or give your own caller `coverHeaders`. Lower `minTokenVersion` to 1 while a router is still on v1.

## the operation differs from the one the token was signed for

An operation over a WebSocket is refused with the code `SUBGRAPH_TOKEN_INVALID`; `onRefused` gets this
reason. The socket opened with a v3 token (the router's `signing.bindSocketOperation`), which opens one
subscription: the `query`, `operationName` or `variables` the socket sent are not the ones the token was
signed over. A plugin that rewrites the params before `subgraphAuth` sees them, or a custom caller that
signs one operation and sends another, does it. Sign the operation sent:

```ts
const token = await signSubgraphToken({
	name: 'products',
	key,
	ws: true,
	nonce: true,
	operation: { query, operationName, variables },
	coverHeaders: [],
});
```

## the socket's token was already used for an operation

A second `subscribe` on a socket that opened with a v3 token: a bound socket opens one operation, once.
Open one socket, with its own token, per subscription (the router does).

## a v3 token binds a WebSocket to one operation, not a body

A `401` with the code `SUBGRAPH_TOKEN_INVALID`: a v3 token was sent in the `x-graxia-subgraph-token` header
of an HTTP request. A v3 token is for the `connection_init` payload of a WebSocket only; sign a request with
its `body` (v1 or v2).

## the token is v1 and this subgraph takes sockets bound to an operation only (requireBoundSockets)

The socket closes with `4401` before the acknowledgement: the subgraph has `requireBoundSockets: true` and
the socket's token is v1 or v2 (the text names the version). Enable `signing.bindSocketOperation` on the
router, or sign with `operation`, or set `requireBoundSockets: false` while a router is not upgraded. A
router that enables it before its subgraphs run a federation package with v3 gets `4401` from them too (an
older subgraph reads "the token version is not v1 or v2"): update the subgraphs first.

## the operation digest is not 43 characters of base64url

The token is v3 and its operation segment is not the 43-character digest `operationDigest` returns, so it
is refused as invalid. A caller that builds the token by hand wrote the segment wrong: sign through
`signSubgraphToken({ ws: true, operation, coverHeaders })`.

## The headers cannot be read: a value or a name is not valid in an HTTP header

Two forms of one fault: the `headers` record holds a value with a CR or LF, or a name that is not an HTTP
header name, so the platform cannot build a `Headers` from it.

- On verify, `verifySubgraphToken` returns `{ ok: false, code: 'SUBGRAPH_TOKEN_INVALID', reason: 'the headers cannot be read: a value or a name is not valid in an HTTP header' }` (it never throws for a bad
  input), and `subgraphAuth` answers a `401`. Pass the `Headers` the server received, not a record you built.
- On sign, `signSubgraphToken` throws `GraxiaConfigError: "headers" cannot be read: a value or a name is not valid in an HTTP header.`
  Strip the line break from the value, or fix the name, before signing:

```ts
const headers = { 'x-user-id': userId.replace(/[\r\n]/g, '') };
```

## subgraphAuth: "signedHeaders" must be an array of header names, such as ['authorization'].

A `GraxiaConfigError` from `subgraphAuth`: `signedHeaders` is a string or an object. Other forms of the same
error: `subgraphAuth: "signedHeaders" holds "bad name", which is not an HTTP header name.` (a name that is
not a header name, empty, or over 128 characters) and `subgraphAuth: "signedHeaders" names 33 headers; a token
covers at most 32.`

## subgraphAuth: "minTokenVersion" is 1 or 2, not 3.

A `GraxiaConfigError`: `minTokenVersion` takes `1` (default) or `2`.

## "coverHeaders" must be an array of header names, such as ['authorization'].

A `GraxiaConfigError` from `signSubgraphToken`: `coverHeaders` is not an array. Related messages:
`"coverHeaders" holds "bad name", which is not an HTTP header name.` (or "is not 1 to 128 characters", "is
not a string"), and `"coverHeaders" names 33 headers; a token covers at most 32.` (also through the router:
a call that sends more than 32 headers cannot be signed in v2).

## "coverHeaders" needs "headers": the values of the covered headers are read from them.

A `GraxiaConfigError` from `signSubgraphToken`: `coverHeaders` names headers and `headers` was not given.
Pass the headers of the call as sent (a `Headers` or a record).

## The subgraph token has expired.

A `401` with the code `SUBGRAPH_TOKEN_EXPIRED`: the signature is good, and the token is past its expiry
(30 seconds after signing by default) plus the subgraph's `skewSeconds` (5). Sign a new token for each
call rather than reusing one. If fresh tokens expire, the two machines' clocks differ: synchronize them
(NTP), or raise `skewSeconds` on the subgraph.

## The connection outlived its subgraph token: reconnect with a new one.

A `ws` WebSocket closed with the code `4403` (a socket closed with `4401` was refused at `connection_init`:
see "This subgraph answers calls signed by its router only." and "The subgraph token is not valid."), or an operation answered with `SUBGRAPH_TOKEN_EXPIRED` whose `fix`
starts "This connection outlived its token". `subgraphAuth` bounds a socket opened with a router token: it
lives `maxConnectionAgeSeconds` after `connection_init` (`maxTtlSeconds`, 300 s, by default), whatever
its token's expiry, so a leaked token cannot keep a socket for ever. `@softistx/graxia-router` reopens its
subscriptions on this close with a new token (events published meanwhile are missed). Any other client
reconnects with a new token: one that reconnects on close resubscribes, but events published while it is
disconnected are not replayed. An event stream has the same limit: see [the last event of an event-stream subscription](#the-subgraph-token-has-expired-the-last-event-of-an-event-stream-subscription). To keep sockets longer, raise `maxConnectionAgeSeconds` (and `maxTtlSeconds`).

```ts
subgraphAuth({
	name: 'products',
	keys,
	maxTtlSeconds: 3600,
	maxConnectionAgeSeconds: 3600,
});
```

## The subgraph token has expired. (the last event of an event-stream subscription)

A signed subscription over `text/event-stream` ended with a `next` event whose error has the code
`SUBGRAPH_TOKEN_EXPIRED`, then `complete`: it reached `maxConnectionAgeSeconds`. `@softistx/graxia-router`
reopens it with a new token on its own; any other client resubscribes with a new token. Raise
`maxConnectionAgeSeconds` (and `maxTtlSeconds`) for streams that must live longer. See
[Event streams](./guide/securing-a-subgraph.md#event-streams).

## subgraphAuth: "maxConnectionAgeSeconds" must be a whole number of seconds from 1 to 2147483, such as 300.

A `GraxiaConfigError` from `subgraphAuth`: the option is zero, negative, fractional, not a number or too
large for a timer (about 24.8 days). Leave it out to follow `maxTtlSeconds`.

## The secret of the subgraph key "2026-11" must be at least 32 bytes

A `GraxiaConfigError` from `subgraphAuth`, `signSubgraphToken`, `verifySubgraphToken` or `assertSigningKey`
(and so from `createRouter`, which checks its `keys` with it): a short secret
can be guessed. Generate one with `openssl rand -base64 48` and give the same value to the router and
the subgraph. An environment variable that is not set gives this error too.

## Two subgraph keys share the kid "2026-11"

A `GraxiaConfigError`: the `kid` is how a subgraph picks the key a token was signed with, so `current`
and `previous` need different ones. Name each key when you create it (a month, a counter), and keep the
name when the key moves from `current` to `previous`.

## No subgraph key was given

A `GraxiaConfigError`: `keys` is missing or an empty list. Pass the key the router signs with:
`keys: { current: { kid, secret } }`.

## The subgraph key set has no "current" key

A `GraxiaConfigError`: `keys` is an object without `current`, such as `{ previous }` alone or a single
key passed where a key set is expected. Pass `keys: { current: { kid, secret } }`, with `previous`
beside it during a rotation, or a list: `keys: [{ kid, secret }]`.

## A signing key must be a subgraph key, { kid, secret }, or a key set, { current, previous? }

A `GraxiaConfigError` from `assertSigningKey`: the value is not an object, such as the secret passed alone.
Pass the key itself, `{ kid: '2026-11', secret }`, or the key set whose `current` signs.

## A subgraph key needs a "kid": one line of 1 to 128 characters, such as "2026-11".

A `GraxiaConfigError`: a key has no `kid`, an empty one, one over 128 characters or one with a line
break. The `kid` names the key in each token, so a subgraph can pick it among two. Any one-line label
works: `{ kid: '2026-11', secret }`.

## The subgraph "name" must be one line of 1 to 256 characters

A `GraxiaConfigError` from `subgraphAuth`, `signSubgraphToken` or `verifySubgraphToken`: `name` is
missing, empty, over 256 characters or has a line break. Give the name the router knows the subgraph
by, the same on both sides: `subgraphAuth({ name: 'products', keys })`.

## "ttlSeconds" must be a positive number of seconds, such as 30.

A `GraxiaConfigError` from `signSubgraphToken`: `ttlSeconds` is zero, negative or not a finite number.
Leave it out for the default 30 seconds, and keep it at or under the subgraph's `maxTtlSeconds`.

## A token "nonce" is true, or 1 to 64 characters of the base64url alphabet

A `GraxiaConfigError` from `signSubgraphToken`: `nonce` is a string that is empty, over 64 characters
or has a character outside `A-Z`, `a-z`, `0-9`, `-` and `_` (a `.` would split the token). Pass
`nonce: true` to draw a random one.

## "skewSeconds" must be zero or a positive number of seconds, such as 5.

A `GraxiaConfigError` from `subgraphAuth` (the message starts with `subgraphAuth:`) or
`verifySubgraphToken`: `skewSeconds` is negative, `NaN` or infinite. An environment variable read with
`Number()` gives `NaN` when it is not set: `skewSeconds: Number(process.env['SKEW'] ?? 5)`.

## "maxTtlSeconds" must be a positive number of seconds, such as 300.

A `GraxiaConfigError` from `subgraphAuth` (the message starts with `subgraphAuth:`) or
`verifySubgraphToken`: `maxTtlSeconds` is zero, negative, `NaN` or infinite. Leave it out for the
default 300 seconds. The bound cannot be turned off; a large number is the closest.

## subgraphAuth: "maxBodyBytes" must be a positive whole number of bytes.

A `GraxiaConfigError` when the plugin is created: `maxBodyBytes` is zero, negative or not a whole
number. Give it in bytes and keep it at the instance's `limits.bodyBytes`: `maxBodyBytes: 2 * 1024 * 1024`.

## subgraphAuth needs its options: subgraphAuth({ name, keys }).

A `GraxiaConfigError`: the plugin was called with no argument. It has no default name and no default
key:

```ts
import { subgraphAuth } from '@softistx/graxia-federation';

subgraphAuth({
	name: 'products',
	keys: {
		current: { kid: '2026-11', secret: process.env['SUBGRAPH_SECRET']! },
	},
});
```

## subgraphAuth: "protect" is 'all' or 'federation', not "none".

A `GraxiaConfigError` when the plugin is created. To leave a subgraph open, remove the plugin; to keep
its public fields open and close `_entities` and `_service`, use `protect: 'federation'`.

## No `extensions.ftv1` in the answer: the router shows no federated trace for this subgraph

A router that collects federated traces sends the header `apollo-federation-include-trace: ftv1` and reads
the subgraph's timings from `extensions.ftv1`. This package ignores the header: the answer has its `data`
and no `extensions.ftv1`, so the router reports the fetch without the subgraph's per-field timings. Nothing
is wrong with the request, and it is the one case of Apollo's subgraph compatibility suite marked
"not supported" in the [compatibility table](../README.md#compatibility).

There is no option to turn on. Federated tracing is on the [roadmap](./roadmap.md) under Later; until
then, time the subgraph with the tracing of your own server.

## Composition

The errors of `composeSupergraph` (`@softistx/graxia-federation/compose`). The first seven are
`GraxiaConfigError`s it throws. The others are the `message` of a `CompositionError` in the `errors` of a
result whose `ok` is `false`: the composer's own wording, with the `code` named in each entry. See the
[composition guide](./guide/composition.md#errors).

### composeSupergraph needs the optional peer "@theguild/federation-composition", which is not installed.

The composer is an optional peer, so that a subgraph does not install it. The process that composes does:

```sh
bun add @theguild/federation-composition
```

### composeSupergraph takes at least one subgraph

The list is empty, or is not an array. Pass one entry per subgraph:

```ts
await composeSupergraph([
	{
		name: 'products',
		url: 'http://products.internal/graphql',
		file: 'products.graphql',
	},
]);
```

### composeSupergraph: subgraphs[0] needs a "name", such as "products".

An entry has no `name`, or an empty one. The name is the subgraph's in the supergraph, and the one the
router calls it by.

### composeSupergraph: two subgraphs are named "products". Give each subgraph its own name.

Two entries share a `name`. A list built from a directory of files often names each subgraph after its
file: check for two files with the same base name.

### composeSupergraph: the subgraph "products" needs a "url", such as "http://products.internal/graphql".

The `url` is written to the supergraph, where the router reads it. Give it even for a supergraph you only
check.

### composeSupergraph: the subgraph "products" takes either "typeDefs" (its SDL) or "file" (the path of its SDL), not both.

Also `…, not neither.` Give the SDL one way: `file: 'products.graphql'`, or `typeDefs` with the SDL
itself. A `typeDefs: undefined` left by a failed read counts as neither.

### composeSupergraph: the file "products.graphql" of the subgraph "products" does not exist.

The message ends with the working directory the path was resolved from. A path beside the calling module
is built from it:

```ts
const file = new URL('./products.graphql', import.meta.url).pathname;
```

### Non-shareable field "Product.name" is resolved from multiple subgraphs

`INVALID_FIELD_SHARING`. Two subgraphs declare the field and at least one does not mark it `@shareable`,
so the router cannot tell which one owns it. A `@key` field is exempt. Pick one:

```graphql
# both resolve it, with the same result
type Product @key(fields: "id") {
	id: ID!
	name: String @shareable
}
```

```graphql
# one owns it; the other only reads it (in a @requires or a @provides)
type Product @key(fields: "id") {
	id: ID!
	name: String @external
}
```

Import what you use: `import: ["@key", "@shareable"]`.

### The following supergraph API query: … cannot be satisfied by the subgraphs because:

`SATISFIABILITY_ERROR`. The message shows a query the supergraph would accept and, per subgraph, why the
router cannot plan it. The usual line is `cannot move to subgraph "profiles", which has field "User.name",
because type "User" has no @key defined in subgraph "profiles"`: the field lives in a subgraph the router
cannot enter for that type. Make the type an entity there:

```graphql
type User @key(fields: "id") {
	id: ID!
	name: String
}
```

and give it a reference resolver (`__resolveReference`). The locations point at the type in the subgraph
the query starts from and at the field in the subgraph that has it.

### On type "Product", for @key(fields: "sku"): Cannot query field "sku" on type "Product"

`KEY_INVALID_FIELDS`. The key names a field the type does not declare in that subgraph. Add the field, or
correct the selection. `createSubgraphSchema` refuses the same mistake when the subgraph is built
([entry above](#keyfields-sku-names-the-field-sku-which-product-does-not-have)).

### Field "Product.weight" is marked @external but is not used in any federation directive

`EXTERNAL_UNUSED`. An `@external` field says "another subgraph resolves this, and I read it". Nothing in
the subgraph reads it. Remove the field, or use it:

```graphql
type Product @key(fields: "id") {
	id: ID!
	weight: Int @external
	shippingCost: Int @requires(fields: "weight")
}
```

### Field "Product.weight" is marked @external on all the subgraphs in which it is listed

`EXTERNAL_MISSING_ON_BASE`. Every subgraph that lists the field marks it `@external`, so none resolves
it. Declare it, without `@external`, in the subgraph that owns it.

### Type of field "Product.price" is incompatible across subgraphs

`FIELD_TYPE_MISMATCH`. The field is `String` in one subgraph and `Int` in another. Use one named type;
subgraphs may differ only in nullability and list wrapping.

### Invalid version v2.10 for the federation feature in @link directive on schema

`UNKNOWN_FEDERATION_LINK_VERSION`, on composer 0.27, which knows federation v2.0 to v2.9. Lower the version in the
`@link` url; `createSubgraphSchema` builds the same range.

### Unknown directive "@tag". If you meant the "@tag" federation directive, you should use fully-qualified name "@federation__tag" or add "@tag" to the `import` argument of the @link to the federation specification.

`INVALID_GRAPHQL`. The subgraph applies a federation directive its `@link` does not import. Add it to
the import list. SDL served by `createSubgraphSchema` cannot have this mistake, which it refuses first;
SDL written by hand or by another tool can.

### Syntax Error: Expected Name, found "}".

`INVALID_GRAPHQL`, with the file, line and column of the token. The SDL of a subgraph does not parse.
Every subgraph is parsed before composing, so the `errors` list each file that fails.

### No queries found in any subgraph: a supergraph must have a query root type.

`NO_QUERIES`, with no location. No subgraph declares a field on the query root. A subgraph of entities
only is fine as long as another one has a `type Query { ... }`.

### The composer threw instead of composing: …

`COMPOSITION_ERROR`. The composer raised an exception on these subgraphs instead of answering with its
errors; the rest of the message is its own. The result is still `ok: false`, so a watcher keeps running.
It is a fault of the composer, or a document it cannot read. Compose the subgraphs one more at a time to
find the one it stops on, and pass that one as SDL text or as a `file` rather than as a document built by
hand.

### The composer returned neither a supergraph nor an error.

`COMPOSITION_ERROR`. The composer answered with no supergraph SDL and no error. `composeSupergraph` never
resolves to an empty supergraph, so it reports this instead. Check that the installed
`@theguild/federation-composition` is in the range the package asks for (`^0.27.2 || ^0.30.0`).

### A composition error has a `subgraph` and no `line`

Not a message: the position of an error between subgraphs is looked up from the type or field its message
quotes, and nothing in the subgraph's SDL matched (the message quotes none, or a name the subgraph does not
declare). The `subgraph`, the `file` and the `message` are still right. SDL given as a string has no
`file`; pass a `Source` to name it. See [where the position comes from](./guide/composition.md#where-the-position-comes-from).

## Checking a supergraph

The errors of `checkSupergraph` and `apiSchemaFromSupergraph` (`@softistx/graxia-federation/compose`).
Neither throws: each entry is the `message` of an error in the `errors` of a result whose `ok` is `false`,
with the `code` named in the entry. An error of `checkSupergraph` also says which SDL it is in:
`supergraph` is `previous` or `next`. See the
[composition guide](./guide/composition.md#an-sdl-that-cannot-be-read).

### Syntax Error: Unexpected <EOF>.

`INVALID_GRAPHQL`. The SDL is empty. For the `previous` supergraph it is most often a file that was
created but never written: check only when the file exists, and write it after the check. An SDL that
stops in the middle of a definition (a truncated file) says `Syntax Error: Expected Name, found <EOF>.`
instead, and the fix is the same.

```ts
const previous = Bun.file('supergraph.graphql');
if (await previous.exists()) {
	const check = checkSupergraph(await previous.text(), result.supergraphSdl);
	// ...
}
await Bun.write('supergraph.graphql', result.supergraphSdl);
```

Any other `Syntax Error: …` has the `line` and `column` of the token: the SDL was edited by hand, or is not
a supergraph. Pass the text `composeSupergraph` wrote.

### A supergraph SDL is a string or a graphql Source, not undefined.

`INVALID_GRAPHQL`, with no position. The value is not text: `undefined` for a variable that was never
set, `object` for a parsed document or a `composeSupergraph` result. Pass the SDL itself:

```ts
checkSupergraph(
	await Bun.file('supergraph.graphql').text(),
	result.supergraphSdl,
);
```

### Unknown type "Hidden".

`INVALID_API_SCHEMA`, with no position. Once the `@inaccessible` elements are taken out, a field, an
argument or an input field still returns a type that is hidden. A composer refuses such a supergraph, so
the SDL was edited after it was composed, or was not composed. Hide the field too, or stop hiding the type:

```graphql
type Query {
	product: Product
	hidden: Hidden @inaccessible
}

type Product {
	id: ID!
}

type Hidden @inaccessible {
	a: Int
}
```

The same code carries graphql's other messages about SDL that is not a schema (`Unknown directive "@x".`,
`There can be only one type named "Query".`), one error per message.

### Type Product must define one or more fields.

`INVALID_API_SCHEMA`, with the position of the type. Every field of the type is `@inaccessible`, so the
API schema would have an empty type. Hide the type itself (and the fields that return it), or leave one
field visible.

### Query root type must be provided.

`INVALID_API_SCHEMA`, with no position when the SDL has no `schema { … }` definition (with one, the position is that of the definition). The SDL has no `Query` type, or `Query` itself is hidden: it is
not a supergraph, or it is one subgraph's SDL. A `Query` whose every field is hidden says
[`Type Query must define one or more fields.`](#type-product-must-define-one-or-more-fields) instead. `checkSupergraph` takes supergraphs (or API schemas),
not the SDL of a subgraph: compose first.

### `checkSupergraph` answers `ok: true` and the change breaks a client

Not a message: `ok` says the two SDLs were read and compared. Read `breaking`:

```ts
if (check.ok && check.breaking.length > 0) process.exit(1);
```

### A field moved to another subgraph and the check reports nothing

Expected: the check compares what a client can query, and the move changes only which subgraph answers.
A change in the `join__` directives, a subgraph url or a `@key` is never listed.
