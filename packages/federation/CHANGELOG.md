# @softistx/graxia-federation

## 0.7.2

### Patch Changes

- c270c12: The optional peer `@theguild/federation-composition` also accepts `^0.30.0`.

## 0.7.1

### Patch Changes

- 31b4452: publish publicly on npmjs
- Updated dependencies [31b4452]
  - @softistx/graxia@0.20.2

## 0.7.0

### Minor Changes

- 312d39d: Bind a WebSocket subgraph token to its operation. `signSubgraphToken` takes `operation` with `ws: true` and `coverHeaders` and signs a v3 token that covers a digest of the operation; `operationDigest` computes it; `verifySubgraphToken` reads v3 and returns the digest. `subgraphAuth` opens the one operation the token was signed for, once per socket, and refuses another with `SUBGRAPH_TOKEN_INVALID`; the new `requireBoundSockets` option (default `false`, flipping in a later minor) refuses socket tokens that are not bound. Roll out in order: subgraphs on this version first, then enable `signing.bindSocketOperation` on the routers.

  The refusal reasons of a token that cannot be read changed: a token has "4 to 7 segments", and its version is "not v1, v2 or v3".

  Fixes #330

## 0.6.0

### Minor Changes

- e9b7359: Sign the propagated headers in a v2 subgraph token. `signSubgraphToken` takes `coverHeaders` and `headers` and signs `v2.<kid>.<exp>[.<nonce>].<hdrs>.<sig>`; `verifySubgraphToken` reads v1 and v2 (`headers` option, `version` and `headers` in the verdict); `subgraphAuth` gets `signedHeaders` (headers a token must cover when the request carries them, a WebSocket's upgrade request included) and `minTokenVersion`. The router signs v2 by default, covering every header it sends (and a socket's upgrade headers), with `signing.skipHeaders` to leave out the ones a proxy changes; `createRouter` throws when a call would cover more than 32 headers.

  Rollout, in this order: upgrade the subgraphs to this release first (a subgraph on an older federation package refuses a v2 token); keep `signing: { version: 1 }` on the routers until every subgraph runs it; then upgrade the routers, and set `signedHeaders` plus `minTokenVersion: 2` on the subgraphs. A replay with a forged header is refused only once the subgraph sets `signedHeaders`.

## 0.5.2

### Patch Changes

- Updated dependencies [c9ffcf6]
  - @softistx/graxia@0.20.0

## 0.5.1

### Patch Changes

- Updated dependencies [8b3a5c7]
  - @softistx/graxia@0.19.0

## 0.5.0

### Minor Changes

- 1aaa625: `subgraphAuth` checks a WebSocket's token at `connection_init`, through the `onConnect` plugin hook of `@softistx/graxia` 0.18: a wrong token, or none under `protect: 'all'`, closes the socket with 4401 before the acknowledgement, instead of refusing each operation. The verification is the same (signature, name, key, expiry with the skew, nonce spent once) and is kept for the connection, so the first operation does not spend the nonce again. `onRefused` is called once for a socket refused at `connection_init`, with the reason escaped. Under `protect: 'federation'` a socket with no token still opens and only its federation fields are refused. The socket's age clock now starts at `connection_init` (it started at the first operation), so an idle socket cannot outlive its token. Needs `@softistx/graxia` 0.18.0 or later.

## 0.4.0

### Minor Changes

- fbd7ddf: `subgraphAuth` takes an `onRefused({ code, reason, request })` option, called for each refused call so an operator can log or count why. The `reason` is the verifier's, with control and non-ASCII characters escaped and cut at 200 characters, and is never sent to the caller. A callback that throws or rejects does not change the refusal.

### Patch Changes

- 6a8624c: `KeyValueCache` gains an optional atomic `add(key, value, { ttlMs })` (set if absent, true when stored), implemented by `createMemoryCache` (one synchronous step) and `redisCache` (`SET NX PX`). `subgraphAuth` spends a token's nonce with it, so two copies of one token arriving together can no longer both pass; a cache without `add` keeps the non-atomic read then write.
- Updated dependencies [6a8624c]
- Updated dependencies [151a84e]
- Updated dependencies [8e6fecf]
  - @softistx/graxia@0.18.0

## 0.3.0

### Minor Changes

- 73ae510: `subgraphAuth` bounds the age of a signed server-sent-events subscription, with the same `maxConnectionAgeSeconds` as a WebSocket: past it the stream ends with a last `next` event whose error has the code `SUBGRAPH_TOKEN_EXPIRED`, then `complete`. An unsigned stream is not bounded.

## 0.2.0

### Minor Changes

- aaf0347: BREAKING (pre-1.0): `subgraphAuth` bounds the life of a WebSocket opened with a router token: the new option `maxConnectionAgeSeconds` (a whole number of seconds from 1 to 2 147 483; `maxTtlSeconds`, 300 by default) closes the socket with `4403` once it is that old, counted from its first operation. The token's own expiry only gates the acceptance of the connection: it does not shorten the socket, so a router that signs short tokens keeps its subscriptions until the age limit, and `@softistx/graxia-router` then reopens them with a new token. An operation sent past that moment is refused with `SUBGRAPH_TOKEN_EXPIRED`. Before, a socket outlived its token for ever, so a leaked token bought an endless socket; a client that keeps a socket open past the token's life now reconnects with a new token, or the subgraph raises the option. Needs `@softistx/graxia` 0.17.0 (`webSocketKey`). See the guide "Securing a subgraph", "WebSocket", and the troubleshooting entry "The connection outlived its subgraph token".

  Migration: a client that keeps a socket open past `maxConnectionAgeSeconds` (300 s by default) must reconnect with a new token when it receives `4403` (`@softistx/graxia-router` does), or raise the option (and `maxTtlSeconds`).

### Patch Changes

- Updated dependencies [aaf0347]
  - @softistx/graxia@0.17.0

## 0.1.0

### Minor Changes

- 5c87c6a: `assertSigningKey`, exported from `@softistx/graxia-federation/token`, checks the key `signSubgraphToken` would sign with, without signing: a secret under 32 bytes or a `kid` that is not one line of 1 to 128 characters throws a `GraxiaConfigError`. Of a key set it checks `current`. A caller that signs later, such as the router, refuses a bad key when it starts.
- 5c87c6a: `checkSupergraph(previousSdl, nextSdl)` (`@softistx/graxia-federation/compose`) tells whether a new supergraph breaks the clients of the one it replaces. Both SDLs are reduced to their API schema, then compared with graphql's `findSchemaChanges`; the result is `{ ok: true, changes, breaking, dangerous, safe }`, each change with its `severity`, graphql's `type` and `message`, and a `fix`. `ok: true` says the comparison ran: the new supergraph can be served when `breaking` is empty. `apiSchemaFromSupergraph(sdl)` gives the API schema alone, as `{ ok: true, schema }`: the supergraph without the definitions and the applications of the specifications its `@link`s name (`@link`, `@join__*`, `join__Graph`, `@tag`…) and without what `@inaccessible` hides, so a field that gains `@inaccessible` counts as removed and a field that moves between subgraphs is no change. An SDL that does not parse (`INVALID_GRAPHQL`) or whose public part is not a valid schema (`INVALID_API_SCHEMA`) is `{ ok: false, errors }`, each error with a `fix`, its position when graphql gives one and, from `checkSupergraph`, the `supergraph` it is in (`previous` or `next`); neither function throws. Both take a string or a graphql `Source`, and need no composer.
- 5c87c6a: `composeSupergraph` (the new `@softistx/graxia-federation/compose` subpath) composes subgraphs into a supergraph. Each subgraph gives its `name`, its `url` and its SDL as `typeDefs` or as the path of a `file`; the result is `{ ok: true, supergraphSdl, id }`, the id being the SHA-256 of the SDL, or `{ ok: false, errors }`. Each error has the composer's `code` and `message`, the `subgraph`, `file`, `line` and `column` it points at (one location per subgraph named, in `locations`), the `coordinate` it is about and a `fix` from a table by code; `formatCompositionErrors` prints them. A syntax error in a subgraph is one of these errors, not a throw. A composer that throws or answers with neither a supergraph nor an error is reported as one `COMPOSITION_ERROR` in the same shape, never as a rejection or an empty supergraph. Composition runs on `@theguild/federation-composition` (MIT), a new optional peer needed by `./compose` only: without it `composeSupergraph` throws a `GraxiaConfigError` that gives the install command. `_service { sdl }` now carries the definitions of `@cost` and `@listSize` when the subgraph applies them without importing them from its federation `@link`, so such a subgraph composes; the two stay local to the subgraph and out of the supergraph.
- 5c87c6a: `createSubgraphSchema` resolves entities. A type with a resolvable `@key` joins `union _Entity`, and the query root gains `_entities(representations: [_Any!]!): [_Entity]!`. Each entity takes `__resolveReference(reference, ctx, info)`, called per representation, or `__resolveReferences(references, ctx, info)`, called once per type with every representation of the request. The answer keeps the order of the request; a `null` or an error stays on its own item. An entity without a reference resolver, or a `@key` naming a field its type does not have, is a `GraxiaConfigError` with `file:line:column` when the schema is built. An `extend type X` whose type the document does not declare is accepted.
- 5c87c6a: `subgraphAuth` lets only the router call a subgraph. The router signs each call with `signSubgraphToken` (the new `@softistx/graxia-federation/token` subpath, on Web Crypto): an HMAC-SHA256 over the key id, the subgraph name, a 30-second expiry and the SHA-256 of the body, sent in the `x-graxia-subgraph-token` header. The plugin answers `401` with `SUBGRAPH_TOKEN_REQUIRED`, `SUBGRAPH_TOKEN_INVALID` or `SUBGRAPH_TOKEN_EXPIRED`, each with a `fix` and a `WWW-Authenticate: GraxiaSubgraph` challenge. `protect: 'all'` (default) refuses every unsigned request; `'federation'` refuses only an unsigned `_entities` or `_service`, for a subgraph that is also a public API. `_service { sdl }` answers signed calls when `introspection` is off. `keys` takes a current and a previous key for rotation, `skewSeconds` (5) the clock difference, `maxTtlSeconds` (300) the longest life a token may claim, and `nonces` a `KeyValueCache` that makes each token single-use. Over a WebSocket the token goes in the `connection_init` payload as `graxiaSubgraphToken`, signed with `ws: true`. `verifySubgraphToken` checks a token outside the plugin.
- 5c87c6a: `createSubgraphSchema` builds an Apollo Federation v2 subgraph from SDL: it reads the federation `@link` (v2.0 to v2.9, imports, `as:` renames, the `federation__` prefix), adds the directive definitions of that version, and serves `_service { sdl }` with the document as written. `federationDirectives(version)` gives the directives for a hand-built schema. Errors about the SDL start with `file:line:column`.
- 5c87c6a: Entity references are typed from `@key`. `SubgraphResolvers<Ctx, R>` takes the `Resolvers` type graphql-codegen generates with `federation: true`, where `__resolveReference` gets a reference typed from the keys of its entity, and adds the batched `__resolveReferences` with the same reference and result types. `createSubgraphSchema<Ctx, Resolvers>()` wraps its second generic that way, and refuses a map typed for another context than `Ctx`: through its field resolvers, as `createSchema` does, and through `__resolveReference` and `__resolveReferences`, which it checks itself. Without codegen, `entity<Ctx>()<Row, 'id' | ['sku', 'package']>({...})` types the reference of one entity from a row type and the names of its key fields: a key name the row does not have is a compile error. New types: `EntityResolvers`, `EntityKey`, `EntityReference`, `ReferenceResult`.

### Patch Changes

- 5c87c6a: `subgraphAuth` checks `skewSeconds` and `maxTtlSeconds` through the token verifier's own `resolveWindow`, so the bounds and messages live in one place. The messages now end like the verifier's (`"skewSeconds" must be zero or a positive number of seconds, such as 5.`, `"maxTtlSeconds" must be a positive number of seconds, such as 300.`), still starting with `subgraphAuth:`; the troubleshooting page is headed by them.
- 5c87c6a: The subgraph is checked against Apollo's subgraph compatibility suite (`@apollo/federation-subgraph-compatibility` 3.0.1) on every change: its `products` schema is a fixture subgraph, and each case is a spec (`_service`, `@link`, the single, multi-field, composite and repeatable `@key`, `@requires`, `@provides`, `@shareable`, `@tag`, `@override`, `@inaccessible`, `@composeDirective`, `@interfaceObject`). The three required cases (`_service`, `@link`, the single `@key`) run on the federation versions from v2.0 to v2.9, the suite's schema on v2.3 to v2.9, and the directive cases on v2.3, the version the suite links. Federated tracing (`ftv1`) is not supported. The README has the compatibility table.
- 5c87c6a: Docs only: the README, the securing-a-subgraph guide and the troubleshooting page read environment variables as `process.env['X']`, and the troubleshooting entry `A signing key must be…` sits with the other key entries.
- 5c87c6a: Docs only: the securing-a-subgraph guide says the router's tokens carry a nonce, so a subgraph with `nonces` accepts its calls.
- 5c87c6a: The shipped docs no longer link to the repository, which is private: a link across packages is the path `node_modules/@softistx/<pkg>/docs/...`, an issue is plain text such as "graxia#225", and the host example is inlined in core's HTTP guide. `CHANGELOG.md` now ships in each tarball, so the plugin reads it from `node_modules`.
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
  - @softistx/graxia@0.16.0
