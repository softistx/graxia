# Migrating from `@alxia/graphql`

`@alxia/graphql` mounts GraphQL Yoga on an alxia app. `@softistx/graxia` is its replacement for a host
that owns `Bun.serve` (or any `fetch` router): the same protections and transports, on graphql 17,
with no engine underneath that the host does not see. This page maps each option and says where
graxia does something different on purpose. A host that owns `Bun.serve`
is shown in the [HTTP guide](./http.md).

## Why a major

The engine changes (Yoga to graxia) and graphql 16 is dropped: every plugin, context type and error
shape is graxia's. Plan it as a migration, not a bump: the table below is the checklist, and the
last section proves each line with a spec.

```sh
bun remove @alxia/graphql graphql-yoga graphql-ws
bun add @softistx/graxia graphql@^17.1.0
```

## Mounting

Before, the endpoint was a route of the alxia app:

```ts
const app = alxia().plugin((app) =>
	graphql(app, { schema, path: '/gql', ws: true }),
);
```

After, the host builds the instance once and calls it from its own route. One import, one call:

```ts
import { createGraxia } from '@softistx/graxia';

const graxia = createGraxia({ schema, path: '/api/gql' });

Bun.serve({
	routes: {
		'/api/gql': (request, server) =>
			graxia.isUpgrade(request)
				? graxia.upgrade(request, server)
				: graxia.fetch(request),
	},
	websocket: graxia.websocket,
});
```

`path` is the whole path the host routes (no prefix is added); `path: false` serves any path. A host that owns
`Bun.serve` is shown in the [HTTP guide](./http.md), with a typed host context, headers and cookies, and a graceful shutdown.

## Options

| `@alxia/graphql`                       | `@softistx/graxia`                                                                                                                                                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`                                 | `path` (the full path, or `false` for any path)                                                                                                                                                                  |
| `schema`, `GraphQLContext<typeof app>` | `createSchema<Ctx>()({ typeDefs, resolvers })`, with `Ctx = InferContext<typeof context>` ([Context](./context.md))                                                                                              |
| Yoga `context`                         | `context: ({ request, serverContext, signal }: ContextInit<Host>) => …`; the host passes `fetch(request, host)`                                                                                                  |
| `maxTokens`, `maxNesting`              | `limits: { tokens, nesting }` ([Limits and caches](./limits-and-caches.md))                                                                                                                                      |
| `parseCache`                           | `caches: { parse, validation }`, or `caches: false`                                                                                                                                                              |
| `bodyLimit`                            | `limits: { bodyBytes }`                                                                                                                                                                                          |
| `ws: true \| { path?, keepAlive? }`    | `subscriptions: { ws: true \| { keepAliveMs, maxPayloadBytes, onConnect, … } }` and `graxia.upgrade` (same path); `keepAlive: false` is `keepAliveMs: 0`                                                         |
| `ide`, `graphiql`, `sandbox`           | the `@softistx/graxia-graphiql` plugin (`node_modules/@softistx/graxia-graphiql/README.md`), see [Explorer](#explorer)                                                                                           |
| `plugins` (Envelop, Yoga)              | graxia `plugins` ([Plugins](./plugins.md)); Envelop plugins through `fromEnvelop` from `@softistx/graxia-envelop`                                                                                                |
| Yoga `maskedErrors`                    | `maskErrors`, `maskError`, `onUnexpected` ([Errors](./errors.md))                                                                                                                                                |
| Yoga `batching`                        | `batching: true \| { limit }` (`true` is 10)                                                                                                                                                                     |
| `requestId`                            | always on, see [Request id and logs](#request-id-and-logs)                                                                                                                                                       |
| `graphqlExecutor`                      | `graxia.execute({ document, variables, signal })` ([Testing](./testing.md))                                                                                                                                      |
| `fieldRateLimit`, `limitFromStore`     | the same names from `@softistx/graxia` ([Rate limiting](./rate-limiting.md))                                                                                                                                     |
| `sameOrigin()`                         | `csrf: { sameOrigin: true \| { allowedOrigins, crossOrigin, onRefused } }`; alxia's `refuse` becomes `onRefused(request, { reason, websocket })` ([Security](./security.md#answering-a-refused-origin-yourself)) |
| `createTestClient`                     | `createTestClient` from `@softistx/graxia/testing`                                                                                                                                                               |
| `cors`                                 | none, see [CORS](#cors)                                                                                                                                                                                          |
| `logging`                              | none, see [Request id and logs](#request-id-and-logs)                                                                                                                                                            |

## A host's own body limit

Drop any body limiter the host wraps around the request and set `limits.bodyBytes` instead. A host
limiter that errors the stream past its limit now answers 400 "The request body could not be read.",
because graxia cannot tell that error from a dropped connection. graxia's own `limits.bodyBytes`
answers 413 "The request body is too large." for both an oversized `Content-Length` and a chunked
body that grows past the limit.

```ts
// Before: `limitBody` is the host's own helper (not part of graxia) that errors
// the request stream past its limit, which graxia reports as 400.
const graxia = createGraxia({ schema });
Bun.serve({
	fetch: (request, server) =>
		graxia.fetch(limitBody(request, 1_000_000), server),
});

// After: graxia counts the body itself and answers 413.
const graxia = createGraxia({ schema, limits: { bodyBytes: 1_000_000 } });
Bun.serve({ fetch: (request, server) => graxia.fetch(request, server) });
```

## What stays in `@alxia/graphql`

`oncePerRequest`, `freshPerMutation`, `clearRequestCache` and `boundedStream` are conventions of an
alxia app, not engine features. They keep working beside graxia because each operation has one
stable context object (`getContext()` and the resolvers' context are the same reference, deferred
fields included): key a cache on it with a `WeakMap`, as they do.

## Setting a header or a cookie

In `@alxia/graphql` a resolver wrote to `context.set` (`set.headers`, `set.cookies`), a value alxia
built for it. graxia has no built-in `set`: the host puts its own in `serverContext` and merges it
after `fetch`, so it stays in control of what a resolver may touch. Keep the name and the resolvers
do not change.

```ts
const graxia = createGraxia({
	schema,
	context: ({ serverContext }: ContextInit<{ set: Headers }>) => ({
		set: serverContext.set,
	}),
});

const set = new Headers();
const response = await graxia.fetch(request, { set });
for (const [name, value] of set) response.headers.append(name, value);
```

Only a single result is still in the host's hands; a streamed response (SSE, multipart) has left, and
a socket has none, so `set` is ignored there. The host snippet of the [HTTP guide](./http.md) keeps a
response set on the host context (a header bag and a `Bun.CookieMap`) and applies it to the response.

## Reporting operations

Yoga logged operations as lines. graxia reports them as telemetry spans (`graphql.request`, one
`graphql.operation` per operation, batch and WebSocket included) on the optional
`@softistx/telemetry` peer ([Telemetry](./telemetry.md)). A host that still wants a log line writes
a plugin:

```ts
const logOperations = definePlugin({
	name: 'log-operations',
	onExecute: ({ args }) => {
		const started = performance.now();
		return ({ result }) => {
			const failed = result !== undefined && 'errors' in result;
			console.info(
				`${args.operationName ?? 'anonymous'} ${failed ? 'failed' : 'ok'} ${Math.round(performance.now() - started)}ms`,
			);
		};
	},
});
```

Over a WebSocket, Yoga's `graphql-ws` `onSubscribe` / `onComplete` observer maps to the same
plugin: the host's per-connection state goes to `graxia.upgrade(request, server, serverContext)` and
is read in `args.contextValue`; a subscription's end is its `signal` aborting. See
[Observe each socket operation](./websocket.md#observe-each-socket-operation).

## Request id and logs

A client's `x-request-id` is never trusted in either library. alxia turned Yoga's id off; graxia
always answers with its own `x-request-id` (the `correlationId` of a masked error), generated per
request, readable with `getRequestId()`. graxia writes nothing to the console for a request, whatever
its status. Unexpected failures go to `onUnexpected` (`console.error` by default, silent when
`NODE_ENV=production`).

## Explorer

`ide`, `graphiql` and `sandbox` are replaced by the `@softistx/graxia-graphiql` plugin: `graphiql()` is on in
development and off in production, with a CSP that names no external source. Apollo Sandbox is the
`apolloSandbox()` plugin, and `sandboxContentSecurityPolicy` is the exact policy it needs. There is
no `renderSandbox` hook: pass the plugin.

The default is `NODE_ENV !== 'production'`, so an **unset `NODE_ENV` serves the page**. A host that
follows its own dev flag moves over with a function, decided per request:
`graphiql({ enabled: () => myDevFlag })`.

## CORS

graxia has no `cors` option: it never sets an `access-control-*` header and answers `OPTIONS` with
405. CORS belongs to the host, which knows its origins, in front of `fetch` (a preflight answered,
the headers added to the response). The HTTP guide's host snippet shows where it goes.

## Peers

Nothing to install beyond `graphql`: the WebSocket protocol is implemented in the package (remove
`graphql-ws` and `graphql-yoga`), and `@softistx/telemetry` is an optional peer, a no-op without it.
`@softistx/graxia-graphiql` and `@softistx/graxia-envelop` are their own packages, installed when used.

## Refusal codes

graxia gives every request-level refusal a stable `extensions.code`, which Yoga does not: match on it
instead of the message. The messages differ from Yoga's; the statuses mostly do not.

| Situation (Yoga answers)                           | graxia status | graxia code                                             |
| -------------------------------------------------- | ------------- | ------------------------------------------------------- |
| body over the limit (413)                          | 413           | `BODY_TOO_LARGE`                                        |
| not a JSON content type (415)                      | 415           | `UNSUPPORTED_MEDIA_TYPE`                                |
| unreadable body, invalid UTF-8                     | 400           | `BODY_UNREADABLE`                                       |
| invalid JSON (400)                                 | 400           | `BODY_NOT_JSON`                                         |
| wrong parameter types (400)                        | 400           | `PARAMS_INVALID`                                        |
| no `query` (400)                                   | 400           | `QUERY_REQUIRED`                                        |
| batching off, over its limit, or a bad entry (400) | 400           | `BATCHING_DISABLED`, `BATCH_TOO_LARGE`, `BATCH_INVALID` |
| wrong method, a mutation over GET (405)            | 405           | `METHOD_NOT_ALLOWED`                                    |
| unacceptable `Accept` (406)                        | 406           | `NOT_ACCEPTABLE`                                        |

The full list, with each message, is in [GraphQL over HTTP](./http.md#refusal-codes).

## Shutdown

There is no `shutdownSignal` option. Call `graxia.dispose()`: in-flight operations are answered, new
requests get 503 `SHUTTING_DOWN`, SSE streams `complete`, sockets close with 1001. One line wires a
signal to it:

```ts
process.on('SIGTERM', () => graxia.dispose({ timeout: 10_000 }));
```

`dispose()` stops only the servers `graxia.serve()` started; a host that owns `Bun.serve` stops it
itself afterwards (`await server.stop()`). The host snippet of the [HTTP guide](./http.md) turns its readiness route to
503 first.

## Aborting an in-process execute

Yoga's executor rejects when its signal aborts. `graxia.execute({ signal })` resolves instead, to
`{ errors: [{ extensions: { code: 'OPERATION_ABORTED' } }] }`, like the HTTP answer. A test that
expected a rejection checks `result.errors?.[0]?.extensions?.code` instead
([Testing](./testing.md#aborting-with-signal)).

## Status and headers from errors

`@alxia/graphql` up to 0.16 (on Yoga) answered this status. Like GraphQL Yoga, graxia reads the `extensions.http` of the GraphQL errors of a single operation answered as plain JSON (`application/json` or `application/graphql-response+json`).

```ts
import { type ErrorHttp } from '@softistx/graxia';

throw new GraphQLError('Email taken.', {
	extensions: {
		code: 'EMAIL_TAKEN',
		http: { status: 409, headers: { 'x-reason': 'dup' } } satisfies ErrorHttp,
	},
});
// HTTP 409, header x-reason: dup, data kept, and the error's extensions are { code: 'EMAIL_TAKEN' }
```

- The highest `http.status` among the errors wins; `http.headers` are merged (a later error wins on a clash), and never override a header a plugin or the response set.
- A status from 200 to 599 only; anything else is ignored. Under `application/json`, the error's `extensions.http.spec` set to `true` ignores its status (the headers still apply), as in Yoga.
- Precedence of the status: a plugin's answer (rate limit, `onParams` refusal) wins, then the errors' status, then the media type's rule (200, or 400 without `data`).
- `http` is removed from the serialized extensions of every transport. The status is read from the masked result: a masked unexpected error carries nothing, unless your `maskError` puts `http` on its error.
- Not copied from Yoga: a result-level `extensions.http`, the 500 for an unexpected error without data (graxia masks it and keeps the media type's rule), and the status and headers on WebSocket and `multipart/mixed`, which only get `http` stripped, and on an SSE query or a subscription failing after its first event, which stay streams. A batch is always 200 here as in Yoga; its entries only lose `http`.
- A subscription that fails before its source stream opens (its `subscribe` throws a `GraphQLError` with `extensions.http`) keeps its event stream and, as in Yoga, the response carries the status and headers of `extensions.http` (`spec: true` drops the status over SSE, its headers still apply), so a 400 or 403 promised before the stream still holds. Without `extensions.http` it is a 200 stream.
- Turn it off with `createGraxia({ errorHttp: false })`.

## graphql 17

graphql 16 is not supported: the peer is `graphql ^17.1.0`, and `@defer` / `@stream` use graphql
17's incremental delivery (`incremental: { format: 'legacy' }` still sends the 2022-08 payloads to
older clients). Upgrade `graphql` first, and any package that still pins 16.

## Parity with @alxia/graphql 0.16.4

The 34 behaviours checked by the parity suite, each proved by a spec. The table is code
(`src/parity/checklist.ts`, in the repository only), and its spec fails when a referenced spec or test title disappears or a difference has
no section above. `same` means the behaviour is kept; the others link to their section.

| #   | Item                                                                                               | graxia                                                                     |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | Host fetch, any path or prefix                                                                     | same                                                                       |
| 2   | Typed host context, context factory, compile check                                                 | same                                                                       |
| 3   | Resolvers set headers and cookies                                                                  | differs: [Setting a header or a cookie](#setting-a-header-or-a-cookie)     |
| 4   | 15 000 tokens, 1 000 nesting, stack overflow                                                       | same                                                                       |
| 5   | Weighted parse cache and validation cache                                                          | same                                                                       |
| 6   | 1 MiB body limit, 413 keeps plugin headers                                                         | same                                                                       |
| 7   | 415 on a non-JSON body                                                                             | same                                                                       |
| 8   | CSRF custom headers                                                                                | same                                                                       |
| 9   | SameOrigin with its full semantics                                                                 | same                                                                       |
| 10  | Persisted operations: strict, sha256, custom key, codes                                            | same                                                                       |
| 11  | Depth limit                                                                                        | same                                                                       |
| 12  | Introspection off outside development                                                              | same                                                                       |
| 13  | Error masking, originalError stripped                                                              | same                                                                       |
| 14  | Batching off, or with a limit                                                                      | same                                                                       |
| 15  | SSE over GET and POST, 12 s keep-alive                                                             | same                                                                       |
| 16  | Multipart incremental delivery                                                                     | same                                                                       |
| 17  | Streams ended on shutdown                                                                          | same                                                                       |
| 18  | WebSocket on the same path through the host upgrade, params, keep-alive or off, 1001, drain        | same                                                                       |
| 19  | Per-operation reporting over HTTP, batch and WebSocket                                             | differs: [Reporting operations](#reporting-operations)                     |
| 20  | Request id never trusted, quiet logs                                                               | differs: [Request id and logs](#request-id-and-logs)                       |
| 21  | GraphiQL development only, Sandbox, CSP                                                            | differs: [Explorer](#explorer)                                             |
| 22  | FieldRateLimit in full                                                                             | same                                                                       |
| 23  | In-process executor with a signal                                                                  | same                                                                       |
| 24  | Test client                                                                                        | same                                                                       |
| 25  | CORS left to the host                                                                              | differs: [CORS](#cors)                                                     |
| 26  | Envelop plugins through an adapter                                                                 | same                                                                       |
| 27  | Multipart uploads                                                                                  | same                                                                       |
| 28  | One stable context per operation                                                                   | same                                                                       |
| 29  | Abort signal reaches subscription resolvers                                                        | same                                                                       |
| 30  | Configurable WebSocket message limit                                                               | same                                                                       |
| 31  | Actionable missing-peer errors                                                                     | differs: [Peers](#peers)                                                   |
| 32  | Host shutdown signal                                                                               | differs: [Shutdown](#shutdown)                                             |
| 33  | Graphql 16 dropped                                                                                 | differs: [graphql 17](#graphql-17)                                         |
| 34  | `extensions.http` status and headers on errors                                                     | differs: [Status and headers from errors](#status-and-headers-from-errors) |
| 35  | A subscription refused before its stream opens keeps its stream, with its `extensions.http` status | differs: [Status and headers from errors](#status-and-headers-from-errors) |
