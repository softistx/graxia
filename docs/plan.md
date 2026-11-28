# graxia — implementation plan

Bun-only GraphQL server engine. Repo `softistx/graxia` (public, MIT), npm scope `@softistx/graxia*`, graphql-js 17 only (peer `^17`). 0.x until apps run it in production (after `@alxia/graphql` switches to it in a major), then 1.0.

## Decisions

- Generic engine that replaces graphql-yoga under the public `@alxia/graphql` package; `@alxia/graphql` keeps the application conventions.
- Bun only (Bun.serve, native WebSocket, Redis through `@softistx/redis`, a peer). No Node/Deno adapters.
- graphql 17 only, @defer/@stream from day one, tracked to each release.
- Schema: any `GraphQLSchema` + SDL/typed-resolvers helper. No code-first builder in v1.
- Executor: graphql 17 execute/subscribe + parse/validation caches; swappable via hook; JIT later as a plugin.
- Plugins: own typed lifecycle hooks, explicit order (pre/post), typed per-request state, context extension with inference. `@softistx/graxia-envelop` adapter for Envelop plugins.
- Transports v1: GraphQL-over-HTTP (graphql-http audit green), SSE (graphql-sse), graphql-ws on Bun WebSocket, @defer/@stream (multipart/mixed and SSE).
- Core built-ins: trusted documents (APQ + manifest, strict in prod), OpenTelemetry, typed context via AsyncLocalStorage + AbortSignal, protections on by default.
- Errors: unexpected masked in prod (generic + correlation id); exposed error with typed `extensions.code` passes through.
- Adapters: PubSub/cache interfaces + in-memory; `@softistx/graxia-redis` on `@softistx/redis` (peer).
- Explorer: `@softistx/graxia-graphiql` (GraphiQL 6 bundled, no CDN) + Apollo Sandbox option; dev on, prod off.
- AI ready: `@softistx/graxia-mcp`, agent-readable schema, Claude Code plugin + llms.txt. (LLM token streaming: not in scope.)
- Docs: README per package + docs/ (guides, troubleshooting, roadmap), no private app names.

## Assumed choices (recommended options taken, reversible)

- Q1 publishing: a "Version packages" PR made locally with `changeset version`; pushing tag `v<x.y.z>` runs publish.yml → `changeset publish` (skips published versions), org secret `NPM_TOKEN`. That token's npm user must be a member of the `graxia` npm org before S8.
- Q2 type checking: `typecheck` = `bun check`; Biome's script is named `lint`/`fix`, never `check`.
- Q3 MCP: use `@modelcontextprotocol/sdk` (web-standard transport), pinned.
- Q4 Redis specs: CI service container when the runner has Docker, otherwise skipped without `REDIS_URL` (run locally).
- Q5 cost defaults: decided in S14 (proposal `cost.max` 5 000, list size 10 without `@listSize`).
- Q6 graphql-sse single-connection mode: later, not v1 (not needed for parity).

## 1. Packages

| Package                     | Responsibility                                                                                                                                                                                                                                                                                                                                                                | Deps                                                           |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `@softistx/graxia`          | `createGraxia`, plugin engine, GraphQL over HTTP, SSE, multipart incremental, graphql-transport-ws on Bun WebSocket, parse/validation caches, limits, CSRF/sameOrigin, introspection policy, trusted documents, fieldRateLimit, error masking, ALS context, AbortSignal, telemetry, `PubSub`/`KeyValueCache` + memory impls, `createSchema`. Subpaths `./testing`, `./agent`. | peer `graphql ^17`; optional peer `@softistx/telemetry ^0.5.0` |
| `@softistx/graxia-redis`    | `redisPubSub()`, `redisCache()` on `@softistx/redis`                                                                                                                                                                                                                                                                                                                          | peer core                                                      |
| `@softistx/graxia-graphiql` | GraphiQL 6 bundled (hashed assets, strict CSP); `apolloSandbox()` (CDN, dev-only CSP exception)                                                                                                                                                                                                                                                                               | peer core                                                      |
| `@softistx/graxia-mcp`      | MCP over Streamable HTTP; tools `graphql_schema`/`graphql_query`/`graphql_mutate` and/or persisted operations as typed tools; OAuth resource server + scopes; runs through `graxia.execute`                                                                                                                                                                                   | peer core; `@modelcontextprotocol/sdk`                         |
| `@softistx/graxia-envelop`  | `fromEnvelop(plugins)` → one graxia plugin                                                                                                                                                                                                                                                                                                                                    | peer core, `@envelop/core`                                     |

Repo extras: `plugins/graxia/` (plugin.json without version, skill `use-graxia`, generated `references/packages.md`, agent `graxia-upgrade-assistant`); `scripts/plugin-index.ts`, `scripts/llms.ts` generating `llms.txt`/`llms-full.txt` (spec fails when stale).

## 2. Core API sketch

```ts
const schema = createSchema<AppContext>()({ typeDefs, resolvers }); // or any GraphQLSchema
const graxia = createGraxia({
  schema, path: '/graphql' /* false: host routes */, env,
  context: async ({ request, serverContext }) => ({ user: await auth(request) }),
  plugins: [],
  limits: { tokens: 15_000, nesting: 1_000, depth: 12, aliases: 30, directives: 50, rootFields: 20, cost: { max: 5_000 }, bodyBytes: 1 << 20, batch: false },
  csrf: { requireHeader: true, sameOrigin: undefined },
  introspection: 'development',
  trustedDocuments: { manifest, store, apq: true, mode: 'strict' },
  errors: { mask: 'production', onUnexpected },
  caches: { parse: { maxBytes, max, ttlMs }, validation: {} },
  subscriptions: { sse: true, ws: { keepAliveMs: 12_000, maxPayloadBytes, connectionInitWaitMs }, pubsub },
  incremental: true, telemetry: { instance, resolverSpans: false }, executor, shutdown: AbortSignal,
});
graxia.fetch(request, serverContext?): Promise<Response>;
graxia.upgrade(request, server, serverContext?): boolean;
graxia.websocket: Bun.WebSocketHandler;
graxia.execute({ query | documentId, variables, operationName }, serverContext?, { signal }): Promise<ExecutionResult | AsyncIterable>;
graxia.serve(options?): Bun.Server;  graxia.dispose(): Promise<void>;  getContext<C>(): C;
```
Plugin: `{ name, enforce?: 'pre'|'post', setup?, onRequest?, onParams?, onParse?, onValidate?, onContext? (typed extend), onExecute?, onSubscribe?, onResultChunk?, onResponse? }`; `createStateKey<T>(name)`; `definePlugin({...})` (or `definePlugin<In>()({...})` when it requires context) infers additions; compile-time "schema context provided" check.
Errors: `exposedError(code, message, { extensions?, fix? })` with typed code map; anything else → `Unexpected error.` + `INTERNAL_SERVER_ERROR` + `correlationId` in prod; `originalError` never serialized.

## 3. Request lifecycle

1. fetch: path/method; explorer page for browser GET text/html when enabled.
2. onRequest: CSRF, sameOrigin, request id (client `x-request-id` never trusted/echoed), OTel span; may `respond`.
3. Streamed body read: 413 past limit (keeps plugin headers), 415 non-JSON (multipart only with uploads), batching refused unless on.
4. onParams: trusted documents (documentId, APQ hash, manifest); strict refuses arbitrary.
5. Parse: token/nesting pre-scan → weighted LRU cache → `parse`; failure `GRAPHQL_PARSE_FAILED` 400.
6. Validate: cache by schema+doc hash; spec rules + limits; introspection off and suggestions stripped in prod.
7. Operation: GET mutation 405; type/name reported.
8. Context: serverContext → `context` → onContext; under ALS; signal = request ∪ shutdown ∪ socket close → graphql `abortSignal`.
9. onExecute/onSubscribe: `experimentalExecuteIncrementally` / `subscribe`, replaceable.
10. Chunks: onResultChunk → masking → encoding (graphql-response+json / json / multipart / SSE / WS).
11. onResponse; streams end on abort or dispose.
    WS: upgrade → connection_init (onConnect, connectionParams → context) → steps 4–10 per subscribe → close.

## 4. Slices (one PR each, Conventional Commits, changeset)

### M0 Skeleton

- **S0** repo skeleton from nxgt-data (lay-out-a-library-monorepo), five private empty packages, `ci.yml` (one light job on pull_request: lint, build, typecheck via `bun check`, affected tests, verify:artifacts, changeset status), `publish.yml` (tags `v*`, `NPM_TOKEN`), AGENTS.md declaring divergences, CLAUDE.md pointer, `plugins/graxia` stub. Accept: install/lint/build/typecheck/test/verify:artifacts green on empty packages.
### M1 HTTP core

- **S1** plugin engine + types (order, short-circuit, after-hooks, state keys, context merging; type tests).
- **S2** `createSchema` (SDL + typed resolvers, optional codegen `Resolvers`).
- **S3** parse/validation pipeline (token/nesting pre-scan 15 000/1 000, stack overflow → parse failure, weighted LRU 64 MiB/1 024/1 h, validation cache, onParse/onValidate).
- **S4** GraphQL over HTTP (GET/POST, negotiation, status codes, 405, streamed 413, 415, opt-in batching, request id, `serve()`). Accept: graphql-http serverAudits MUST+SHOULD green against real Bun.serve.
- **S5** context + cancellation (ALS `getContext`, serverContext, one context per operation, abortSignal, `shutdown`, `dispose()` drain; ALS benchmark in PR).
- **S6** errors (masking + correlation id, `exposedError` typed codes + `fix`, `onUnexpected`).
- **S7** `graxia.execute` + `@graxia/core/testing` client (GET, POST, headers, persisted hash, typed documents, status).
- **S8** core docs + roadmap; first publish `@graxia/core` 0.1.0.
### M2 Subscriptions & incremental

- **S9** PubSub typed interface + memory impl, filter/map, abort-safe.
- **S10** SSE (graphql-sse distinct connections, GET/POST, 12 s keep-alive, cancel on abort/dispose; graphql-sse client tests). Note (S6): every payload goes through `rt.maskResult`, after `onResultChunk`.
- **S11** @defer/@stream over multipart/mixed and SSE; onResultChunk. Note (S5): a streamed body must be tracked by the lifecycle (so `dispose()` drains it), aborted by the shutdown signal, and have ALS wrapped around its async iterator. Note (S6): each incremental payload goes through `rt.maskResult`, after `onResultChunk`.
- **S12** graphql-transport-ws on Bun WebSocket (close codes 4400/4401/4403/4408/4409/4429, onConnect, connectionParams, keep-alive, maxPayloadBytes, 1001 on dispose, `upgrade()`); graphql-ws client interop. Note (S5): sockets and their streams follow the same rule as S11 (lifecycle tracking, shutdown abort, ALS around the iterator). Note (S6): every `next` payload goes through `rt.maskResult`, after `onResultChunk`.
- **S13** `@graxia/redis` (pubsub + cache, reconnect/resubscribe); publish 0.2.
### M3 Security, trusted documents, OTel

- **S14** operation limits (depth, aliases, directives, root fields, cost `@cost`/`@listSize`), codes + limit + `fix`.
- **S15** CSRF (Yoga semantics, custom headers), sameOrigin (null refused, allow/json/refuse, 403 no-store), introspection/suggestions off in prod.
- **S16** trusted documents (Relay/codegen/plain manifests, APQ errors, documentId, strict `PERSISTED_QUERY_ONLY`, key extractor, KeyValueCache store) over HTTP, SSE, WS, execute.
- **S17** `fieldRateLimit` (aliases/fragments, single, consume(key,cost), limitFromStore, ipv6Prefix, 429 Retry-After, custom code).
- **S18** OpenTelemetry (request/parse/validate/execute spans, optional resolver spans, no-op without peer; in-memory exporter tests).
- **S19** production profile spec + `docs/guide/production.md`; publish 0.3.
### M4 Explorer

- **S20** `@graxia/graphiql` (Bun.build bundle, hashed immutable assets, config in data- attribute, CSP `script-src 'self'`, dev only; no external URLs; asset resolution from packed tarball).
- **S21** Apollo Sandbox option (exact Apollo hosts in CSP, dev-only, documented); publish 0.4.
### M5 MCP & AI

- **S22** `@graxia/core/agent` (`@needs`, `@constraint`, `@errors` directives; `printSchemaFor(schema, { can })`; `lintDescriptions`; `fix` on errors).
- **S23** `@graxia/mcp` Streamable HTTP + generic tools (mutation refused in graphql_query).
- **S24** OAuth (RFC 9728 metadata, WWW-Authenticate, verifyToken, scopes mcp:read/mcp:write, principal in context).
- **S25** persisted operations as typed tools (JSON Schema from variables, output schema, required descriptions).
- **S26** Claude Code plugin + llms.txt generation (stale-file specs); publish 0.5.
### M6 Envelop & alxia parity

- **S27** `@graxia/envelop` (`fromEnvelop`, setParseFn/setExecuteFn/setSubscribeFn; tested with depth-limit, generic-auth, response-cache, persisted-operations on graphql 17).
- **S28** multipart uploads (off by default, own byte limit, Bun FormData File, CSRF enforced).
- **S29** parity suite + `examples/host-embedding` (external router, context, upgrade, shutdown); publish 0.6 → `@alxia/graphql` may start its major.

### M7 Federation and router

Integration branch `feat/federation` off `develop`; one PR per slice into it (`CHANGESET_BASE=origin/feat/federation bun run changeset:status`); one PR into `develop` at the end. `ci.yml` already runs on `feat/**`. Every slice: tests, README + `docs/guide`, changeset, green bar, then `bun run plugin:index && bun run llms`.

#### Assumed choices (M7)

- `onPlan` fires per plan step (a root fetch or an entity fetch), not once per operation: the planner is stitching-based and has no whole-operation plan.
- Explain is a recorded trace of what ran, not a precomputed plan.
- The Redis plan cache is a shared plan record plus a warm-up list after cold start or hot reload; it does not skip planning.
- The dev command is `graxia-router dev`; core gets no bin.
- The Apollo subgraph compatibility suite is ported to `bun:test` for the bar; the official suite runs locally with `bun run conformance:subgraph`.
- Both packages lose `"private": true` in S51 and are ready for their first release (0.1.0, from the minor changesets); nothing is published from `feat/federation`.

#### Architecture

**Packages**

| Package                       | Responsibility                                                                                                                                                                                                                                                                                                                             | Deps                                                                                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@softistx/graxia-federation` | Subgraph side: `createSubgraphSchema`, federation directive definitions per `@link` version, `_service { sdl }`, `_entities`, `_Any`, `_Entity`, `__resolveReference` / `__resolveReferences`, `subgraphAuth()` plugin. Subpaths `./compose` (`composeSupergraph`, `checkSupergraph`) and `./token` (sign/verify, shared with the router). | peer core, `graphql ^17`; optional peer `@theguild/federation-composition` (MIT), needed by `./compose` only, with an actionable missing-peer error                                                               |
| `@softistx/graxia-router`     | `createRouter`, subgraph transports (HTTP, in-process, SSE, graphql-transport-ws), router plugin phases, supergraph source and hot reload, plan record and cache, `defineRouterConfig`, bin `graxia-router`. Subpaths `./config`, `./mcp`.                                                                                                 | peer core; deps `@softistx/graxia-federation` (`workspace:^`), `@graphql-tools/federation` (pinned exact), `zod ^4`; optional peers `@softistx/graxia-mcp`, `@softistx/graxia-redis`, `@softistx/graxia-graphiql` |

`@softistx/graxia-graphiql` gains an explain tab and a dev overlay (additive options). Apollo's composition (Elastic-2.0) is never a runtime or shipped dependency. Dev-only audit tooling is allowed: S39's `@graphql-hive/federation-gateway-audit` pulls `@apollo/composition` and `@apollo/query-graphs` in transitively, as a devDependency of the router that no published package carries; they declare graphql ^16 as a peer and run on 17 here.

**Subgraph schema transform** (`createSubgraphSchema<Ctx>()({ typeDefs, resolvers })`)

1. Parse the SDL with locations, keeping a `Source` name per file for error messages.
2. Read `extend schema @link(url: ".../federation/v2.x", import: [...])` and resolve imports, `as:` renames and the `federation__` prefix.
3. Append the directive definitions of that version that the document does not declare (same approach as `withCostDefinitions`), plus `FieldSet`, `link__Import`, `link__Purpose`, `_Any`, `_Service` and `Query._service`.
4. Collect entity types (object types with a resolvable `@key`, and `@interfaceObject` types); add `union _Entity` and `Query._entities(representations: [_Any!]!): [_Entity]!` when there is at least one.
5. Lift `__resolveReference` and `__resolveReferences` out of the resolver map. Core's `attachFields` in `packages/core/src/schema/attach.ts` refuses unknown `__` keys, so they are held in a per-schema registry and the rest goes to core's `createSchema`.
6. `_service.sdl` is the print of the original document, not `printSchema`, which drops directive applications.
7. `_entities` groups representations by `__typename` and calls `__resolveReferences(refs, ctx, info)` once per type, or `__resolveReference` per item. Results return in input order, a per-item error keeps its path, and `__typename` is stamped for `_Entity` resolution.
8. Boot-time `GraxiaConfigError` for an entity without a reference resolver, or a `@key` naming an unknown field, with file and line.

Typing: codegen's `typescript-resolvers` with `federation: true` types the reference from the `@key` fields. `SubgraphResolvers<Ctx, R>` adds the batched variant with the same reference type and checks `ctx` with `InferContext` through the existing `ContextCheck`. Without codegen, `entity<Ctx>()<Row, 'id' | 'sku'>({...})` gives the same compile-time check on key names.

**Router inside graxia's lifecycle**

- `createRouter` builds a generation: `{ supergraph id, stitched schema, subgraph executors, graxia instance }`.
- The stitched schema comes from `getStitchedSchemaFromSupergraphSdl({ supergraphSdl, onSubschemaConfig, batch: true })`. `onSubschemaConfig` replaces each subgraph's executor with graxia's own (Bun `fetch`, in-house SSE, multipart and WebSocket clients, per R1's convention).
- The generation's graxia instance is `createGraxia({ schema: stitched, ...edge options })`. All of core's steps 1 to 11 therefore run unchanged against the public API schema: limits, cost, CSRF, trusted documents, introspection policy, masking, telemetry, SSE, WebSocket, `@defer`, `execute`.
- No special executor is needed: the stitched schema's resolvers delegate, and core's `experimentalExecuteIncrementally` / `subscribe` drive them.
- The router returns a Graxia-shaped object (`fetch`, `upgrade`, `isUpgrade`, `websocket`, `execute`, `serve`, `ready`, `dispose`, `limits`, `trustedDocuments`, `schema` as a getter) plus `supergraph`, `reload()` and `explain()`.

**Where the router phases fire**

| Phase                | Fires                                                                                                            | Payload (besides `state`)                                                          | May                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------- |
| `onSupergraph`       | at first load and at each swap, before the supergraph is served (awaited), outside any request                   | `{ id, sdl, schema, subgraphs, previous? }`                                        | observe; warm caches; fail the start by throwing  |
| `onPlan`             | inside step 9, per plan step (root fetch or entity fetch), before its fetches; after-hook when the step is built | `{ kind, typeName, subgraph, fieldNodes, context }`                                | observe; annotate the plan record                 |
| `onSubgraphRequest`  | before each subgraph call, including subscription starts                                                         | `{ subgraph, url, document, variables, operationType, headers (mutable), signal }` | set headers, `respond(result)`, `setFetch`        |
| `onSubgraphResponse` | after each call; per event for streams                                                                           | `{ subgraph, status, headers, result, durationMs }`                                | `setResult`                                       |
| `onSubgraphError`    | network failure, timeout, non-2xx without a GraphQL body, malformed body                                         | `{ subgraph, error, attempt }`                                                     | `retry()`, `setResult`, rethrow as `exposedError` |

- Ordering is core's `enforce: 'pre' | 'post'` order; after-hooks run in reverse.
- A non-2xx answer that has a GraphQL body is a response, not a failed call: it goes to `onSubgraphResponse` with its `status`, not to `onSubgraphError`.
- `state` is the operation's `RequestState` (the fork of the client request), carried to executors through the context. `createStateKey` values set in `onRequest` are therefore readable in `onSubgraphRequest`.
- Built-in order on `onSubgraphRequest`: header allow-list, then user plugins, then signing last, so the token covers the final body.
- `defineRouterPlugin` extends `definePlugin` with these five hooks. A plain `GraxiaPlugin` or `fromEnvelop(...)` is accepted as is.
- Plugin `setup` runs once (first generation) and `onDispose` once (router dispose); later generations get the same plugin objects with those two stripped.

**HMAC token**

- Header `x-graxia-subgraph-token: v1.<kid>.<exp>.<sig>`, all base64url except `exp` (unix seconds).
- `sig = HMAC-SHA256(key[kid], "v1\n" + kid + "\n" + subgraphName + "\n" + exp + "\n" + sha256(body))`.
- TTL 30 s by default, 5 s clock skew, constant-time compare.
- Rotation: the router signs with `keys.current`; `subgraphAuth({ name, keys: [current, previous] })` accepts either by `kid`.
- A WebSocket relay sends the token in `connection_init` (`payload.graxiaSubgraphToken`), signed over `"ws"` instead of the body hash.
- Refusals: 401 `SUBGRAPH_TOKEN_REQUIRED`, `SUBGRAPH_TOKEN_INVALID`, `SUBGRAPH_TOKEN_EXPIRED`, each with a `fix`.
- `protect: 'all'` (default) refuses every unsigned request; `'federation'` refuses only `_entities` and `_service`, for a subgraph that is also a public API.
- A signed request also answers `_service` when introspection is off.
- A replay of the same body within the TTL is possible: documented, with an optional nonce cache on `KeyValueCache`.

**Hot reload**

- Sources: `supergraph: string | { file, watch? } | { url, pollMs?, headers? }`.
- File: `fs.watch` with debounce and a content hash. URL: poll with `If-None-Match`.
- A new SDL builds generation N+1 fully and awaits `ready`. `onSupergraph` runs during the new generation's setup, before the swap, so a hook that throws keeps the old generation (and can see a supergraph that never serves when `dispose()` abandons the reload). Then the current pointer is swapped atomically, and the old generation gets `dispose({ timeout: reload.drainMs })` (30 s default), so in-flight requests finish on the schema they started on.
- A failing build keeps the old generation and reports through `onUnexpected` (and the dev overlay).
- The stable `websocket` handler dispatches each socket to the generation that upgraded it. Long subscriptions on the old generation end at `drainMs` with 1001 and clients reconnect.

**In-process subgraphs**

- `subgraphs: { users: app }` or `{ users: { app, path?, serverContext? } }`.
- The executor calls `app.fetch(new Request('http://graxia.local/graphql', ...), serverContext)`: no socket, but the subgraph's full pipeline, including SSE for subscriptions.
- `graxia.execute` is not used because it refuses subscriptions and incremental results (`packages/core/src/server/execute.ts`).
- SDL is read with a signed `{ _service { sdl } }` at start and composed with `composeSupergraph`.
- `{ url, sdl? }` entries may be mixed in.
- S40 ships the `keys` option with it (the SDL read has to be signed): every subgraph call carries the token. S42 moves the signing into the last `onSubgraphRequest` built-in and adds `propagate`.

**Plan cache keying**

- Key: `sha256(supergraphId) + ':' + sha256(document text) + ':' + (operationName ?? '') + ':' + overrideLabelsHash`.
- Value: the plan record, a serialisable tree `{ subgraph, kind, typeName, keyFields, selection, dependsOn }`. Durations live only in the per-request trace.
- Memory: LRU on core's memory cache. Redis: any `KeyValueCache` (`redisCache()`).
- A supergraph swap changes the first segment, so nothing is invalidated by hand.

**Core surface**

No change is planned. Additive candidates only if S30 or a later slice shows the need, each named in its PR:

- a public way to tag a socket with its generation (today via a symbol key in `serverContext`, which `SocketData` keeps);
- `rawBody` on `OnParamsPayload` (today `subgraphAuth` hashes `request.clone()` in `onRequest`, bounded by `content-length`);
- per-request relaxation of operation limits for signed router calls (today: document generous subgraph limits, since subgraphs are not public).
- an exported way to add `@defer` and `@stream` to a schema built outside `createSchema` (S30: the stitched schema lacks them, and core's helper is internal; the spike rebuilt the schema from `toConfig()` with graphql's two directives; taken in S44: core exports `withIncrementalDirectives`, which the router applies to the stitched schema).

Taken in S38, additive: core exports the types of its options check (`NeededContext`, `RequireContext`, `RequirePluginContext`, `NoPlugins`), so `createRouter` checks every plugin's required context as `createGraxia` does, in its direct and curried forms. The CSRF header key stays internal: the router reads it by its registered symbol.

Taken in S41, additive: core exports `sortByEnforce`, the order it gives a plugin list (`enforce: 'pre'` first, then the others, then `'post'`), so the router runs its phases and its dispose-once loop in the same order as core's stages.

#### Slices

Each entry: scope · files · API · tests · docs · size · depends on.

Nothing publishes before the PR from `feat/federation` lands: `publish.yml` runs from tags on `develop`, so changesets accumulate on `feat/federation`; S51 makes both packages publishable (no `"private": true`, `publishConfig.access: "restricted"`), and the release follows the Version PR.

- **S30** `chore(router): spike @graphql-tools/federation on graphql 17 under Bun`
  - Scope: private `packages/router` skeleton with one spec. A fixture supergraph goes through `getStitchedSchemaFromSupergraphSdl` into `createGraxia`, with fake executors, on graphql 17.1. It covers a query with an entity hop, a mutation, `@defer` across an entity boundary, a subscription with a cross-subgraph field, and abort propagation. It also runs five audit suites, wraps `delegationPlanBuilder`, checks that `buildASTSchema` accepts `extend schema @link`, checks codegen 7's `federation: true` output, and dispatches sockets across two generations.
  - Output: a findings table in the PR, and R7 to R9 updated. Gate: any red item that is not patchable upstream stops M7 for a planner decision.
  - Files: `packages/router/{package.json,src/spike.test.ts}`, root lockfile.
  - API: none. Docs: none (private).
  - Size S. Depends on: nothing.

- **S31** `feat(federation): subgraph schema with the federation v2 directives and _service`
  - Scope: package scaffold (`create-a-package`, private), transform steps 1 to 3 and 6, `@link` versions v2.0 to the newest v2.x that the pinned composer supports, `as:` renames, and `@composeDirective` custom links passed through.
  - Files: `packages/federation/src/{index,create-subgraph-schema,link,directives,service}.ts`; AGENTS.md table.
  - API: `createSubgraphSchema`, `federationDirectives`, `SubgraphSchemaOptions`.
  - Tests: SDL round trip per version, rename cases, error messages with file and line.
  - Docs: README, `docs/guide/subgraph.md`.
  - Size M. Depends on S30.

- **S32** `feat(federation): entities with __resolveReference and batched __resolveReferences`
  - Scope: transform steps 4, 5, 7 and 8; multiple, multi-field and nested keys; `@interfaceObject`; `resolvable: false`; null and error per item; order preserved.
  - Files: `src/{entities,any-scalar,registry}.ts`.
  - API: resolver keys `__resolveReference`, `__resolveReferences`.
  - Tests: unit; in process through `createTestClient`; one call per type asserted.
  - Docs: `docs/guide/entities.md`, troubleshooting.
  - Size M. Depends on S31.

- **S33** `feat(federation): entity references typed from @key`
  - Scope: `SubgraphResolvers<Ctx, R>`, the `entity<Ctx>()` helper, a codegen fixture with `federation: true` (same layout as `packages/core/src/schema/codegen-fixture`), and `ContextCheck` reuse so resolvers generated for another context are refused.
  - Files: `src/types.ts`, `src/codegen-fixture/*`, `*.test-d.ts`.
  - API: the types above.
  - Tests: type tests where a mistyped key and a wrong context are compile errors.
  - Docs: `docs/guide/typed-entities.md`; a section in core's `codegen.md`.
  - Size M. Depends on S32.

- **S34** `feat(federation): router token and the subgraphAuth plugin`
  - Scope: `./token` (`signSubgraphToken`, `verifySubgraphToken`, key set type), `subgraphAuth()` with `protect`, two keys, skew, an optional nonce cache, and the `_service` exemption from the introspection policy for signed calls.
  - Files: `src/token/*`, `src/auth/*`.
  - API: `subgraphAuth`, `./token` exports, three error codes.
  - Tests: vectors, expiry, rotation, tampered body, unsigned `_entities` refused, WebSocket `connection_init` variant.
  - Docs: `docs/guide/securing-a-subgraph.md`.
  - Size M. Depends on S32.

- **S35** `test(federation): subgraph compatibility suite in the bar`
  - Scope: the suite's `products` schema as a fixture subgraph. Its cases become `bun:test` specs: the SDL checks, and each `_entities` query as the router sends it (single, multiple, multi-field and composite keys, `@requires`, `@provides`, `@interfaceObject`). `ftv1` is reported as not supported. The official suite is a local script, `bun run conformance:subgraph`: it starts the fixture subgraph and runs `fedtest pm2 --endpoint ... --failOnRequired` (Node 24, no Docker). It is not part of the PR bar and has no workflow file; it runs in the daily full pass.
  - Files: `packages/federation/src/compat/*`, `scripts/conformance-subgraph.ts`, root `package.json` (script `conformance:subgraph`), AGENTS.md (Scripts section).
  - Tests: this slice is the test.
  - Docs: a compatibility table in the README.
  - Size M. Depends on S32.

- **S36** `feat(federation): composeSupergraph with readable errors`
  - Scope: `./compose` on `@theguild/federation-composition`. Input `{ name, url, typeDefs | file }[]`; output `{ supergraphSdl, id }` or errors as `{ code, message, subgraph, file, line, column, fix }`. The position comes from the schema coordinate in the message mapped to the subgraph AST; the fix hint comes from a table by error code.
  - Files: `src/compose/{index,compose,locate,fixes}.ts`; `exports` and `nxgt.entrypoints`.
  - API: `composeSupergraph`, `CompositionError`, `formatCompositionErrors`.
  - Tests: a fixture per frequent code (`INVALID_FIELD_SHARING`, `SATISFIABILITY_ERROR`, key and external errors), missing-peer error.
  - Docs: `docs/guide/composition.md`.
  - Size M. Depends on S31.

- **S37** `feat(federation): breaking-change check against the previous supergraph`
  - Scope: `checkSupergraph(previousSdl, nextSdl)`. Both are reduced to their public API schema (join and link machinery and `@inaccessible` stripped), then compared with graphql 17's `findSchemaChanges`, and classed breaking, dangerous or safe with a fix hint.
  - Files: `src/compose/{api-schema,check}.ts`.
  - API: `checkSupergraph`, `apiSchemaFromSupergraph`.
  - Tests: removed field, tightened argument, an `@inaccessible` addition counted as a removal.
  - Docs: a section in `composition.md`. The `--check` flag itself lands in S47.
  - Size S. Depends on S36.

- **S38** `feat(router): createRouter over a supergraph, queries and mutations`
  - Scope: the real package (the spike spec is replaced), a single generation, the HTTP executor on Bun `fetch` (timeout, abort, no redirect followed, one `_entities` batch per type per tick), mutations serial, the Graxia-shaped return value, and edge options passed to core unchanged, with core's plugin-context check (direct and curried forms).
  - Errors: a failed call is `SUBGRAPH_UNAVAILABLE`, `SUBGRAPH_TIMEOUT` or `SUBGRAPH_BAD_RESPONSE` with `extensions.subgraph`. In production the router masks by default (owner decision assumed, not answered, 2026-11-21): the three codes are masked like any unexpected error, and an error a subgraph returned is forwarded only when it carries an `extensions.code` other than `INTERNAL_SERVER_ERROR`, reduced to `message`, `path`, `extensions.code` and `extensions.fix`; every other returned error is masked and reported to `onUnexpected` as a `SubgraphError`. `forwardSubgraphErrors: 'verbatim'` opts out, with its risk documented. Outside production errors are forwarded as returned, with `extensions.subgraph` added.
  - Files: `packages/router/src/{index,create-router,generation,stitch,forward,errors,options}.ts`, `executor/{http,response}.ts`; core's `index.ts` (type exports only).
  - API: `createRouter`, `Router`, `RouterOptions`, `CheckedRouterOptions`, `ForwardSubgraphErrors`, `SubgraphError`, `ROUTER_ERROR_CODES`, `DEFAULT_SUBGRAPH_TIMEOUT_MS`, `MAX_SUBGRAPH_TIMEOUT_MS`, codes `SUBGRAPH_UNAVAILABLE`, `SUBGRAPH_TIMEOUT`, `SUBGRAPH_BAD_RESPONSE`.
  - Tests: three fixture subgraphs on `Bun.serve`; limits, cost, CSRF, trusted documents and introspection-off verified at the router; a subgraph that masks nothing (a database url, a stack and an exception in its error) under production; malformed bodies, redirects and statuses; type tests of the plugin-context check.
  - Not in this slice: a cap on the size of a subgraph response (filed separately).
  - Docs: README, `docs/guide/router.md`, `docs/guide/errors.md`, `docs/troubleshooting.md`.
  - Size L (about 1 200 lines; split the errors if it grows). Depends on S30, S32.

- **S39** `test(router): federation gateway audit in the bar`
  - Scope: `audit.test.ts` imports `serve` from `@graphql-hive/federation-gateway-audit` (devDependency, pinned). Per suite it fetches `/<id>/supergraph` and `/<id>/tests`, builds a router, and compares `data` and error presence as the audit's own runner does. Failing cases go to a committed, counted `expected-failures.ts`, so a regression and a fix both show; a spec fails when the list is stale.
  - Files: `packages/router/src/audit/*`.
  - Tests: this slice is the test. Fallback if `serve` misbehaves on Bun: run it with `node` as a child process.
  - Docs: the audit score in the README.
  - Size M. Depends on S38.

- **S39b** `feat(router): null the whole response on a CRITICAL_ERROR` (#221)
  - Scope: when an error of a router response carries `extensions.CRITICAL_ERROR === true`, the router answers `data: null` and keeps the errors, masked as usual in production.
  - Tests: a focused spec; the three `CRITICAL_ERROR` cases leave `packages/router/src/audit/expected-failures.ts`.
  - Docs: the router README and guide "Compatibility" sections, and the score.
  - Size S. Depends on S39.

- **S40** `feat(router): in-process subgraphs and composition at start`
  - Scope: the `subgraphs` option (apps, URLs, mixed), the in-process executor over `app.fetch`, SDL through a signed `_service`, composition through `./compose`, and composition errors at start in the readable format.
  - Files: `src/executor/in-process.ts`, `src/subgraphs.ts`.
  - API: `subgraphs` option, `InProcessSubgraph`.
  - Tests: the S38 scenarios with no socket; a typed host context is required when the app's `HostCtx` has required keys.
  - Docs: `docs/guide/in-process-subgraphs.md`, testing recipe.
  - Size M. Depends on S36, S38.

- **S41** `feat(router): router plugin phases`
  - Scope: `defineRouterPlugin`, the five phases as in the architecture table, the setup-once and dispose-once wrapping, state carried to executors, `onPlan` through the wrapped plan builder, hook errors reported like core's (`GraxiaPluginError`), and Envelop plugins accepted.
  - Files: `src/plugins/{define,types,engine,run,lifecycle,plan,state,supergraph}.ts`.
  - API: `defineRouterPlugin`, `RouterPlugin`, payload types.
  - Tests: ordering, after-hooks, short-circuit, retry, state visibility, type tests.
  - Docs: `docs/guide/router-plugins.md` (the plugin spec: ordering, per-request state, which phase sees what), linked from core's `plugins.md`.
  - Size L. Depends on S38.

- **S42** `feat(router): header allow-list and signed subgraph calls`
  - Scope: `propagate: { headers, perSubgraph }` (nothing forwarded by default; hop-by-hop headers never; the client's `x-request-id` never, the router sends its own id), response header allow-list back to the client (`set-cookie` opt-in), signing as the last `onSubgraphRequest` built-in, `keys: { current, previous? }`.
  - Files: `src/security/{propagate,sign}.ts`.
  - API: options `propagate`, `signing`.
  - Tests: end to end with `subgraphAuth`; rotation with no failed request; a direct call to a subgraph refused.
  - Docs: `docs/guide/router-security.md`.
  - Size M. Depends on S34, S41.

- **S43** `feat(router): supergraph from a file or URL with hot reload`
  - Scope: sources, watcher and poller, the generation swap as specified, `router.reload()`, `router.supergraph`, a failed reload keeping the old generation, and the WebSocket dispatch across generations.
  - Files: `src/supergraph/{source,watch,poll,swap}.ts`.
  - API: `supergraph` option forms, `reload`, `reload.drainMs`.
  - Tests: zero failed requests under a request loop during a swap; an in-flight request finishes on the old schema; a bad SDL is kept out; sockets drain.
  - Docs: `docs/guide/supergraph-and-hot-reload.md`.
  - Size M. Depends on S41.

- **S44** `feat(router): @defer through the router`
  - Scope: router-level `@defer` (core's incremental executor over the stitched schema, multipart and SSE, both formats). Documented limit: fields of one subgraph fetch arrive together, so the gain is across entity boundaries. Subgraph-level defer is Later.
  - Files: specs mostly, `src/executor/http.ts` if a multipart reader is needed.
  - API: none new.
  - Tests: the deferred payload arrives after the slow subgraph answers; abort cancels the pending fetch.
  - Docs: a section in `router.md` and in core's `incremental.md`.
  - Size S. Depends on S38.

- **S45** `feat(router): federated subscriptions over SSE and graphql-transport-ws`
  - Scope: the subscription executor per subgraph (`subscriptions: 'sse' | 'ws'`, SSE by default, in-process through `fetch`), an in-house SSE reader and a graphql-transport-ws client on Bun's `WebSocket` (one upstream per operation; multiplexing Later), the token on both, fields of other subgraphs resolved per event, client leave and `dispose` closing the upstream, and phases firing per event.
  - Files: `src/executor/{sse-client,subscribe,subscribe-iterate,upstream}.ts` and `src/executor/ws/` (done).
  - API: `subscriptions` per subgraph (done); the `onSubgraphRequest` payload gains `transport`.
  - Tests: both client transports against both upstream transports, upstream close and error, shutdown.
  - Docs: `docs/guide/federated-subscriptions.md`.
  - Size L. Depends on S42, S43.

- **S46** `feat(router): plan record, plan cache and spans`
  - Scope: the plan record built from `onPlan` and the fetch trace; `planCache: { store?, max?, ttlMs? }` with memory by default and any `KeyValueCache` for Redis; a warm-up of the hottest documents after cold start and swap; spans `graphql.router.plan` and `graphql.subgraph.request` on `@softistx/telemetry` with trace context propagated; `router.explain()`.
  - Files: `src/plan/{record,cache,warmup}.ts`, `src/telemetry.ts`.
  - API: `planCache`, `explain`, `PlanRecord`.
  - Tests: keying, a swap changing the key, a Redis spec skipped without `REDIS_URL`, an in-memory exporter.
  - Docs: `docs/guide/plan-cache.md`; a recipe in graxia-redis's guide.
  - Size M. Depends on S41, S43.
  - As built: the router is stitching-based, so there is no whole-operation plan; the record is assembled from the `onPlan` steps and the fetch trace, and `router.explain` plans the document over stand-in data (a mock answer over the public schema) with no call and no host hook. The files are `src/plan/{record,key,options,shape,cache,hot,mock,dry,context,queue,warm,explain,planner,wire,calls,plugin}.ts` and `src/telemetry.ts` instead of `record, cache, warmup`: `key` hashes the supergraph id, the document and the operation name, `hot` counts the hottest documents, `queue`, `warm` and `explain` work on the plan context (the cache and the hot tracker), `planner` assembles them. The background queue holds at most 20 plans and plans a document only once it has been seen twice; the shared store receives only those plans and a hot list without inline literals. The cached value is the JSON of the steps, so a stored plan is serializable.

- **S47** `feat(router): typed config and the graxia-router CLI`
  - Scope: `defineRouterConfig()` (zod-validated at start, errors naming the key and a fix), bin `graxia-router` with `start`, `compose [--out] [--check <previous>]` and `check`, exit codes for CI, `/healthz` and `/readyz`.
  - Files: `src/config/{define,schema,load}.ts`, `src/cli/*`, `bin`; `scripts/artifacts` gains a bin check for `verify:artifacts`.
  - API: `defineRouterConfig`, `RouterConfig`, the bin.
  - Tests: config type tests, CLI specs through `Bun.spawn`, `--check` exits 1 on a breaking change.
  - Docs: `docs/guide/cli.md`, `config.md`.
  - Size M. Depends on S37, S43.
  - As built: the config module is `src/config/{define,schema,load}.ts` plus `kit.ts`, `schema-sources.ts`, `schema-security.ts`, `schema-core.ts` and `issues.ts` (zod 4, a strict object per level with custom messages: `router config: <path> <problem>`, one line per issue, thrown as a `GraxiaConfigError`). The CLI is `src/cli/{bin,run,args,commands,compose,start,help,io,version}.ts`, built to `dist/cli/bin.js`. Core has no health routes, so the router gains a `health` option (`/healthz`, `/readyz`; off in `createRouter`, on in the CLI) handled in the swap's `serve`, which with `health` may listen before the first generation. `compose --check` reuses federation's `checkSupergraph`; federation and core are unchanged. `verify:artifacts` runs each bin with `--help` and `--version` (compared with the package version), checks the installed bin's `#!` line and that the tarball holds each `bin` target. `compose` needs `subgraphs`.

- **S48** `feat(router): dev command for subgraphs and router in watch`
  - Scope: `graxia-router dev` runs the config's subgraphs (in-process modules or commands) and the router. An SDL change recomposes and hot reloads; composition errors print in the terminal (file, line, fix) and go out on a dev event stream; the last good supergraph keeps serving.
  - Files: `src/cli/dev.ts`, `src/dev/{watch,events}.ts`.
  - API: `dev` block of the config.
  - As built: `src/cli/{dev,signals,port}.ts` (the signal handling and `PORT` of S47, extracted) and `src/dev/{options,compose,spawn,loop,serve,start,watch,events}.ts`, with `src/config/schema-dev.ts` for the `dev` block. Dev serves through its own `Bun.serve` over `router.fetch`, `upgrade` and `websocket`, since the event stream is not a router route; it writes each composition to a temporary supergraph file and calls `router.reload()`, so the swap, its drain and its last-good behaviour are S43's. `composeAtStart` gained a `files` map so that a composition error names the SDL file and line. No `/healthz` in dev. Core, federation and envelop are unchanged.
  - Tests: edit a fixture SDL and see the new field served; a broken SDL keeps the old one and emits the error.
  - Docs: `docs/guide/dev.md`.
  - Size M. Depends on S40, S47.

- **S49** `feat(graphiql): query plan explain tab and composition error overlay`
  - Scope: a GraphiQL plugin tab reading `extensions.queryPlan` (the router adds it only outside production and with `x-graxia-explain: 1`): subgraph per field, fetch order, durations. An overlay subscribed to the dev event stream. Options `explain` and `devEvents`, off unless the router turns them on. The strict CSP is unchanged (same origin).
  - Files: `packages/graphiql/src/client/{explain,overlay}.tsx`, `src/options.ts`; `packages/router/src/dev/explain.ts`.
  - API: `GraphiQLOptions.explain`, `GraphiQLOptions.devEvents`.
  - Tests: page config, the extension absent in production, bundle size noted in the PR.
  - Docs: graphiql guide, router `dev.md`.
  - As built: router `src/dev/explain.ts` (the `explainPlugin`, installed in `internalPlugins` only when the `explain` option is on and `NODE_ENV` is not `production`; `dev` sets the option) plus an `explain` router option and config key. GraphiQL gets `src/client/{explain,overlay}.tsx` and the testable logic in `src/client/{plan,events}.ts`. `dev` hands the plugin a server-context hint (`graxia.dev`: `{ explain, events }`) that `graphiql()` reads in `onRequest`, so the options turn on without the config naming them; an explicit option wins. `devEvents` must be a same-origin path. The CSP is unchanged.
  - Size M. Depends on S46, S48.

- **S50** `feat(router): MCP over the supergraph`
  - Scope: `./mcp` with `routerMcp(router, options)`, building `createMcp` per supergraph generation and swapping it in (the server follows the router's active supergraph on the first request after a swap, and on `refresh()`; `onSupergraph` runs before the swap, so it cannot be the trigger). `createMcp` reads the schema once (`packages/mcp/src/create.ts`), so the instance is rebuilt rather than patched. Persisted-operation tools are revalidated on swap; a failure stops the previous tools (fail closed: the endpoint answers 503 with `MCP_SWAP_FAILED`, calls in flight finish) and reports; each tool runs on the executor of the generation it was built for. `@inaccessible` is never visible; `@tag` is usable in `can`.
  - Files: `packages/router/src/mcp/*`.
  - API: `routerMcp`.
  - Tests: tools run across subgraphs; a tool list change after reload; strict trusted documents honoured.
  - Docs: `docs/guide/mcp.md`; a pointer in graxia-mcp's README.
  - Size S. Depends on S43.

- **S51** `docs(examples): federation example, guides and first publish`
  - Scope: `examples/federation` (private; `users`, `products` and `reviews` subgraphs plus a router; in-process test; subscriptions; signed calls; MCP; `dev` script), run by the root `test`. A federation section in `production.md`. Remove `"private": true` from both packages. AGENTS.md, core README, `docs/plan.md` risks and `docs/roadmap.md` updated. Then the PR from `feat/federation` to `develop`.
  - Files: `examples/federation/*`, docs, manifests.
  - Tests: the example's spec and a production-profile spec for the router.
  - Size M. Depends on all above.

- **S52** `feat(graphql): subgraph option and a router recipe` (alxia repository, after the graxia release)
  - Scope: a `federation` option on `@softistx/alxia-graphql` that builds the schema with `createSubgraphSchema` and adds `subgraphAuth`, plus a router recipe in its docs. No application is split.
  - Tests: that package's e2e.
  - Size S. Depends on the published S51.

#### Risks (M7)

R7 to R15 and the open unknowns for S30 are in [6. Risks](#6-risks).

## 5. Parity checklist vs @alxia/graphql 0.16.4

1 host `fetch(request, serverContext)`, any path/prefix · 2 typed host context + `context` option + compile-time check · 3 resolvers set headers/cookies · 4 maxTokens 15 000 / maxNesting 1 000, stack overflow caught · 5 weighted parse cache + validation cache · 6 body limit 1 MiB, 413 keeps plugin headers · 7 415 non-JSON · 8 CSRF custom headers · 9 sameOrigin full semantics · 10 persisted operations (strict, sha256Hash, custom key, error codes) · 11 depth limit · 12 introspection off outside dev · 13 masked errors, originalError stripped · 14 batching off / `{ limit }` · 15 SSE GET+POST 12 s keep-alive · 16 multipart incremental · 17 streams ended on shutdown · 18 graphql-ws on same path via host upgrade, connectionParams, keep-alive or false, 1001, drain · 19 per-operation reporting (HTTP, batch, WS) · 20 request id never trusted, quiet logs · 21 GraphiQL dev-only, Apollo Sandbox, CSP per page, renderSandbox equivalent · 22 fieldRateLimit full · 23 in-process executor with signal · 24 test client · 25 CORS off (host owns it) · 26 Envelop plugins via adapter · 27 multipart uploads · 28 one stable context per operation · 29 abort signal to subscription resolvers · 30 configurable WS message limit · 31 actionable missing-peer errors · 32 host shutdown signal · 33 graphql 16 dropped (why alxia's switch is a major).

## 6. Risks

- R1 graphql 17 ecosystem (envelop, graphql-tools, graphql-ws, graphql-sse peer 16): protocols written in-house, clients dev-only; adapter docs list tested plugins.
- R2 incremental response format (17's pending/incremental/completed; client support varies; may still change): pin ^17, incremental specs on every bump.
- R3 GraphiQL under strict CSP: shipped on GraphiQL 6 (inline styles → `style-src 'unsafe-inline'`, Monaco workers → `worker-src 'self'`, no `blob:`), 2.58 MB gzip bundle.
- R4 Redis pub/sub reconnect: solved by `@softistx/redis`'s shared, reconnecting raw subscriber.
- R5 ALS overhead on Bun: measure in S5; explicit context stays primary.
- R6 MCP spec/SDK churn: pin SDK, track spec revision.

### M7 Federation and router

- **R7 graphql-tools on graphql 17.** S30, a spike whose spec S38 replaced, found `@graphql-tools/federation` 4.6.6 (moved to 5.0.0 in #278) working on graphql 17.1 under Bun. What S38 keeps under test, in `packages/router/src/*.test.ts`: a query with entity hops across three subgraphs and one `_entities` call per type per tick (`create-router.test.ts`), mutations in order (`create-router.test.ts`, `concurrency.test.ts`), and the abort signal, which upstream's executors read from `request.signal` or `request.info.signal` (graphql 17 sets neither) and the router's own executor reads from `info.getAbortSignal()` (`production.test.ts`, `concurrency.test.ts`). The S30 findings that are no longer under test, and the slice that restores each: the federation gateway audit, of which a run of all 41 suites passed 38 (two, `corrupted-supergraph-node-id` and `non-resolvable-interface-object`, expect `data: null` on an error marked `CRITICAL_ERROR`, a rule of `@graphql-tools/executor` that graphql-js's `execute` does not have; the router applies it to its responses since S39b (#221, done: `packages/router/src/critical.ts`, a plugin `createRouter` gives core as `internalPlugins` (#224), so it runs after the host's and wraps the execute function so that after-hooks and masking read `data: null`; the planner's errors are coded `SUBGRAPH_PLAN_FAILED` and masked in production since #225; `critical.test.ts`); `partial-union-complex` returns a field the audit expects null, with upstream's own executor too, cause tracked in #222), S39, which also adds the audit dependency back (done: `packages/router/src/audit/audit.test.ts` runs the 46 suites of 0.0.3 in the bar, 197 of 199 cases pass since S39b applied the `data: null` rule, and the two that do not, both of `partial-union-complex` (#222), are listed with their reason in `expected-failures.ts`); `delegationPlanBuilder` wrapped on the stitched schema, which sees each entity step but not a root fetch, S41 (done: `packages/router/src/plugins/plan.ts` wraps the plan builder and the resolvers of each merged type, so a hook that throws fails every object of its step, and the executor reports the root steps; `plugins/plan.test.ts`); a socket that stays on the generation that upgraded it while the old one drains with 1001, S43; `@defer` across an entity boundary (the initial payload leaves before the deferred entity fetch ends) and the `@defer` and `@stream` directives the stitched schema lacks, S44 (done: `packages/router/src/defer.test.ts`; core exports `withIncrementalDirectives`); a subscription with a cross-subgraph field, S45 (done: `packages/router/src/subscriptions.test.ts`, over `sse` and `ws` upstreams; `src/executor/{subscribe,sse-client}.ts`, `src/executor/ws/`). The two findings that are not the router's (`extend schema @link` through `buildASTSchema`, and codegen's `federation: true`) are under test in `packages/federation`. S39 covers every bump; the pin is exact. Fallbacks, unused so far, in order: an upstream fix; a thin compatibility shim on `info` in the stitched resolvers; `@graphql-hive/router-query-planner` (MIT, declares Bun) with an own executor, which is the "own planner later" path taken early.
- **R8 no whole-operation plan.** See "Assumed choices (M7)". S30 confirmed that `onStitchedSchema` reaches `schema.extensions.stitchingInfo.mergedTypes[type].delegationPlanBuilder`, and that a wrapper set there is called with the source subschema and returns the target subschemas of each entity step. It never sees a root fetch, so `onPlan` builds root steps from the subgraph executor (`onSubgraphRequest`) and entity steps from the wrapper. A subschema is named after its `join__Graph` enum value (`ACCOUNTS`), so the router maps it back to the subgraph's name. These are internals, not a public API: S39 re-checks them on every bump, and if they move, `onPlan` degrades to a trace built from `onSubgraphRequest` alone.
- **R9 generation swap.** Plugin `setup` and `onDispose` semantics, socket dispatch through `serverContext`, and long subscriptions cut at `drainMs`. S30 confirmed the dispatch with no core change: one `Bun.serve` with a stable websocket handler, a symbol key in `serverContext` that `SocketData` keeps, an old socket that still validates against its own supergraph and keeps its subscription after the swap, then closes with 1001 when its generation is disposed, while the new socket stays open. The static options of the websocket handler (`maxPayloadLength`…) come from one generation and do not change at a swap. If the wrapping proves fragile, the alternative is an additive core way to replace the schema, which is a larger change.
- **R10 composition fidelity.** The Guild's composer is MIT but has no hints and may differ from Apollo's on edge cases. The supergraph is validated by building the stitched schema in `composeSupergraph`'s tests, and the audit runs on Apollo-composed supergraphs.
- **R11 composition error positions.** They are heuristic (coordinate parsed from the message). When not found, the error still names the subgraph and file, without a line.
- **R12 conformance weight.** The official subgraph suite runs outside the PR bar; the port can drift. `bun run conformance:subgraph` in the daily full pass is the check, and the port names the upstream version it mirrors.
- **R13 token replay within the TTL and cost of hashing the body twice.** Short TTL, optional nonce cache, TLS between router and subgraphs documented; `rawBody` in core only if measured.
- **R14 subgraph limits against router-built queries.** Entity batches can exceed depth, alias or cost defaults; the guide gives subgraph settings. A per-request relaxation for signed calls would be the additive core change.
- **R15 dependency weight.** `@graphql-tools/federation` pulls about 15 packages, including `@whatwg-node/fetch` and `dataloader`. Only the router carries them, and `verify:artifacts` checks the packed install.
- **R16 first release of two packages at once.** S51 removes `"private": true` from router and federation. `npm pack --dry-run` on both ships `dist`, `docs`, `README.md`, `LICENSE` and `package.json` only (no test, no example, no secret, no app name), and `verify:artifacts` installs both from their tarballs as a consumer. `publish.ts` refuses while a changeset is pending or a version is 0.0.0, so the first release is the Version PR (0.1.0 for each), then `changeset git-tag`. Access stays `restricted` like every other package; opening it is a later, deliberate change.
- **Unknowns closed by S30:** socket dispatch across generations works (R9). graphql 17's `buildASTSchema` refuses `extend schema @link` while the directive is undefined (`Unknown directive "@link"`) and accepts it once the federation definitions are appended, keeping the application in `extensionASTNodes` and `@key` on the type's `astNode`. Codegen 7 with `federation: true` emits `FederationTypes`, `FederationReferenceTypes` (one `GraphQLRecursivePick` per `@key`, in a union) and a `__resolveReference` typed with them, and no batched variant, so `SubgraphResolvers` adds `__resolveReferences` itself. The audit's `serve` runs on Bun and its `@apollo/subgraph` subgraphs run on the single graphql 17.1 copy; it brings `@apollo/composition` (Elastic-2.0) as a devDependency only.

## Reference files

`@alxia/graphql` 0.16.4 sources and production guide; the repository skeleton follows the nxgt library monorepo layout.
