# Deliberate duplication

## Deliberate duplication

- `packages/graphiql/src/client/transport.ts` `toResponse`/`byteLength` copy the toolkit's `toSubscriptionResponse`/`byteLength`
  (`@graphiql/toolkit` `create-transport`): they are private there, and the SSE subscription needs the same
  `TransportResponse` shape (`ok`, timing, sizes) the response pane reads. Change the toolkit's shape, change the copy
  (`transport.test.ts`).
- `packages/redis/src/channel.ts` copies core's `channelOf` and `splitPublishArgs` instead of importing them:
  core keeps them internal (not in its public surface), and the `topic:id` channel is a wire format that two
  processes on different versions must agree on, so Redis owns it. `channel.test.ts` pins both copies to the
  same output; change one, change the other.
- `packages/router/src/supergraph/drain.ts` copies the settle-or-time-out race of core's `lifecycle.drain` (`packages/core/src/server/lifecycle.ts`, a closure there, not exported), and the router needs the same "settle or time out" for its own drain. Change one, check the other.
- `packages/router/src/telemetry.ts` loads the optional `@softistx/telemetry` peer the way core's `src/telemetry/api.ts` does, and `packages/router/src/plan/dry.ts` exports a `bareState` stand-in for the request state: core keeps its loader and its state factory internal. Change core's loader, check the copy. The same file's `MAX_TOKENS` (`plan/dry.ts`) copies core's parse limit. Install one copy of `@softistx/telemetry` per router: with two, the router's spans and its calls do not share a parent.
- `packages/router/src/defer-scope.ts` copies the tri-state `if` and the `@skip`/`@include` rules of core's `would-be-incremental.ts` (`packages/core/src/server/`): core keeps them internal. Change one, check the other. The router treats an uncertain `if` as active (it never streams a root field); core treats it as inactive.
- `packages/mcp/src/tools/operation.ts` copies core's parse fix texts (`PARSE_FIX`, the token-limit fix, and `Flatten the operation.` of the
  nesting overflow, from `packages/core/src/document/parse.ts`):
  core does not export them. Change core's wording, change the copy.
- `packages/mcp/src/operations/documents.ts` reads the three `TrustedManifest` formats itself instead of using
  core's `normalizeManifest`: core keeps it internal, and the reader must also report a bad entry by its id
  rather than throw on the first. A fourth manifest format in core is added there too
  (`operations-tools.test.ts` runs the three).

- `packages/router/src/create-router.ts` copies two things core keeps internal. `CSRF_HEADER` is
  `Symbol.for('graxia.csrfHeader')`, core's `csrfHeaderKey` (`packages/core/src/security/header-key.ts`): the
  router mirrors it so `createTestClient(router)` reads it. `shuttingDown` repeats the `503` `SHUTTING_DOWN`
  body of core's `shuttingDown` (`packages/core/src/server/request.ts`), for a router disposed while it was
  still composing, which has no instance to answer (so no `x-request-id`). Change core's key or wording, change the copies
  (`create-router.test.ts`, `start-lifecycle.test.ts`).
- `packages/federation/src/types.ts` `ReferenceContextCheck` repeats the property name of core's
  `ResolversContextMismatch` (`createSchema<Ctx>: these resolvers expect another context (see expected)`):
  core does not export it, and one troubleshooting entry covers both refusals. Change core's wording, change the copy.
- `packages/router/src/critical.ts` `isSingle` copies core's `isSingleResult`
  (`packages/core/src/server/stage.ts`): core keeps it internal. A new stream shape in core is added there too
  (`critical.test.ts`, "streams").
- `packages/router/src/plugins/lifecycle.ts` (the reverse-order dispose loop that runs every `onDispose` and
  rethrows the first error, and the `ready` set of the plugins whose `setup` completed) and
  `packages/router/src/plugins/engine.ts` `hooksOf` (a phase's hooks bound to their plugin, in `sortByEnforce`
  order) are near-copies of core's `packages/core/src/plugins/engine/dispose.ts`, `setup.ts` and
  `engine/index.ts`: core runs both per instance and keeps them internal, while a router runs `setup` and
  `onDispose` once across the instances it builds. Change core's dispose order or what it counts as set up,
  change the copies (`plugins/lifecycle.test.ts` pins them).
- `packages/router/src/config/schema*.ts` (the zod schema of the router config) restates the runtime validators of `createRouter` and its helpers (`resolve.ts`, `security/propagate.ts`, `supergraph/source.ts`, ...) instead of calling them: the config is read before any router exists, and every problem must be reported at once with its key path (`router config: <path> ...`), which a validator that throws on the first one cannot do. The keys are what can drift: `config/define.test-d.ts` pins the config's types to `RouterOptions`, and `config/schema-keys.test.ts` pins the schema's keys to it. Change a runtime check, change the schema's.
- `packages/router/src/serve-routes.ts` `DEFAULT_PATH` (`/graphql`) copies core's default `path` (applied as `options.path ?? '/graphql'` in `packages/core/src/server/resolve-options.ts`; `options.ts` documents it): `reservedPaths` needs it to refuse a `serve({ routes })` entry on the GraphQL path before any generation exists, and core keeps no exported constant. `serve-routes.test.ts` ("refuses a route on the path of the router", a router with the default `path`) pins it; change core's default, change the copy.
- `packages/graphiql/src/options.ts` repeats the `DEV_HINT` key (`'graxia.dev'`) and the hint's shape that `packages/router/src/dev/serve.ts` puts in the server context: graphiql cannot import the router (the router depends on nothing of graphiql, and graphiql must stay usable under core alone). `packages/graphiql/src/explain.test.ts` pins the graphiql side; change one, change the other.
- `packages/router/src/executor/ws/state.ts` `SOCKET_AGE_CODE` (4403) repeats the close code of
  `packages/federation/src/auth/socket-age.ts` `AGE_CLOSE_CODE`, which is graphql-transport-ws "Forbidden": core
  keeps its `CloseCode` internal (do not export it). Federation closes a socket with 4403 at its
  `maxConnectionAgeSeconds`; the router reads a 4403 before the acknowledgement as a refusal and one after it as
  the socket's age limit, and reopens the upstream (`ws/reconnect.ts`). Change the code in one, change the other.
