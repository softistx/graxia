# Roadmap

Where graxia is going, as what you get. A direction, not a commitment.

## Now

- **Moving to the `@softistx` scope** — the five packages are now `@softistx/graxia`, `@softistx/graxia-envelop`, `@softistx/graxia-graphiql`, `@softistx/graxia-mcp` and `@softistx/graxia-redis` (they were `@graxia/*`). Same code and API; replace the dependencies and the imports ([migration guide](packages/core/docs/guide/migrating-from-graxia-scope.md)). The old names are deprecated.
- **Federation and a router** (M7): split a graph into services and serve it as one.
  - `@softistx/graxia-federation` turns a graxia schema into an Apollo Federation v2 subgraph: `@key`, `@shareable`, `@requires`, `@provides`, `@override`, `@inaccessible`, `@tag`, `@interfaceObject`, `@composeDirective`. Entities resolve one by one or in one batched call per type, and their references are typed from the keys.
  - It composes subgraphs into a supergraph for CI, with errors that name the file, the line and a fix, and a check for breaking changes against the previous supergraph.
  - `@softistx/graxia-router` serves the supergraph on `Bun.serve` with everything a graxia endpoint already has: limits and cost, CSRF, trusted documents, telemetry, `@defer`, subscriptions over SSE and WebSocket, MCP.
  - The router also brings typed plugin phases around each subgraph call, header propagation by allow-list, signed subgraph calls so subgraphs refuse direct traffic, hot reload of the supergraph without dropped requests, and subgraphs run in process for tests and single-service deployments.
  - A plan record and `router.explain`, a plan cache (memory or Redis) warmed after a swap, and `graphql.router.plan` and `graphql.subgraph.request` spans with `traceparent` to each subgraph.
  - A typed `graxia-router.config.ts` and the `graxia-router` command: `start` with `/healthz` and `/readyz`, `compose` with a breaking-change check, and `check`, with exit codes for CI.
  - One command runs subgraphs and router in watch, with a query-plan view in GraphiQL.
  - Later: schema registry adapters, a response cache, subgraph-level `@defer`.
  - Ready for the first release (0.1.0 of both packages): a worked example in `examples/federation`, a federation section in the production guide, and the packages are no longer private.

## Not planned

- Node or Deno adapters; graxia is Bun only.
- graphql 16 support.
- A code-first schema builder in v1: bring any `GraphQLSchema`, or use SDL with
  typed resolvers.

## Shipped

- **A repository you can build on** (M0) — five packages, a green build, type
  check, test and artifact check.
- **A GraphQL endpoint on `Bun.serve`** (M1, in `@graxia/core` 0.1.0) —
  `createGraxia({ schema })` gives you `fetch`, GraphQL over HTTP that passes the
  graphql-http audit, a typed plugin system with ordered hooks and per-request
  state, parse and validation caches, per-request context with cancellation,
  masked errors with typed codes, and an in-process `execute` with a test client.
- **Subscriptions and incremental delivery** (M2, in `@graxia/core` 0.2.0 and
  `@graxia/redis` 0.1.0) — a typed PubSub, subscriptions over SSE and
  graphql-transport-ws on Bun's WebSocket, `@defer` and `@stream` over
  `multipart/mixed` and SSE, a key-value cache contract, and Redis PubSub and cache
  on Bun's Redis client.
- **Secure by default** (M3, in `@graxia/core` 0.3.0 and `@graxia/redis` 0.1.1) — operation
  limits (depth, aliases, cost with `@cost` / `@listSize`), CSRF prevention and a WebSocket
  `Origin` check, introspection and suggestions off in production, trusted documents (manifests,
  `documentId`, automatic persisted queries, strict mode), `fieldRateLimit`, spans on `@opentelemetry/api`
  and a production guide.
- **A built-in explorer, telemetry and typed context** (M4, in `@graxia/core` 0.4.0,
  `@graxia/redis` 0.2.0 and `@graxia/graphiql` 0.1.0) — GraphiQL 4 bundled with no CDN under a
  strict content security policy ([#21](https://github.com/softistx/graxia/issues/21)) and an Apollo
  Sandbox option ([#22](https://github.com/softistx/graxia/issues/22)), both development-only;
  telemetry on `@softistx/telemetry` instead of `@opentelemetry/api`
  ([#67](https://github.com/softistx/graxia/issues/67)); `InferContext` writes the resolver context
  once ([#42](https://github.com/softistx/graxia/issues/42)); a PubSub in Yoga's shape
  ([#69](https://github.com/softistx/graxia/issues/69)); a codegen-proof `createSchema` that refuses
  resolvers generated for another context.
- **Ready for agents** (M5, in `@graxia/core` 0.5.0 and `@graxia/mcp` 0.1.0) — a schema printer
  that shows an agent what it may do (`@graxia/core/agent`), an MCP server over Streamable HTTP
  with schema, query and mutation tools, an OAuth resource server and persisted operations as
  typed tools (`@graxia/mcp`), and an `llms.txt` and a Claude Code plugin index generated from the
  packages and their docs.
- **Envelop and migration** (M6, in `@graxia/core` 0.6.0 and `@graxia/envelop` 0.1.0) — run Envelop
  plugins unchanged (`@graxia/envelop`), a parity suite and a host-embedding example so applications on
  `@alxia/graphql` can move to graxia, with a migration guide, and multipart file uploads (see
  [File uploads](../packages/core/docs/guide/uploads.md); streaming uploads are Later).
