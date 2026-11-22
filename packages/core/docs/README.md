# @softistx/graxia documentation

`@softistx/graxia` is the Bun-native GraphQL server engine on graphql 17: hand it a schema and get a
`fetch` handler that speaks GraphQL over HTTP, extended through typed plugins. These pages go
deeper than the [npm page](../README.md): each guide covers one area, with examples you can copy.

New here? Read the quick start on the npm page, then [GraphQL over HTTP](./guide/http.md) and
[Plugins](./guide/plugins.md).

## Guides

- [GraphQL over HTTP](./guide/http.md): `createGraxia`, `fetch` / `serve`, status codes, batching, request id.
- [Migrating from the `@graxia` scope](./guide/migrating-from-graxia-scope.md): the new package names, first versions and a codemod.
- [Migrating from `@alxia/graphql`](./guide/migrating-from-alxia-graphql.md): option mapping, the deliberate differences and the 34-item parity table, with a runnable host.
- [Plugins](./guide/plugins.md): hooks, ordering, short-circuit, request state, typed context.
- [Context, cancellation and shutdown](./guide/context.md): `getContext()`, `signal`, `dispose()`.
- [Schema](./guide/schema.md): `createSchema`, SDL, typed resolvers, codegen resolvers.
- [Codegen](./guide/codegen.md): graphql-codegen's `Resolvers`, `contextType` with `InferContext`, mappers, `enumValues`, coming from Yoga / Apollo.
- [Subscriptions over SSE](./guide/subscriptions.md): `graphql-sse` distinct connections mode, keep-alive, cancellation, Bun idle timeout.
- [Subscriptions over WebSocket](./guide/websocket.md): `graphql-transport-ws`, `connectionParams` and `onConnect`, close codes, closing a socket from a plugin (`webSocketKey`, `WebSocketHandle`), own `Bun.serve`.
- [`@defer` and `@stream`](./guide/incremental.md): multipart/mixed and SSE, formats, clients, masking, cancellation.
- [PubSub](./guide/pubsub.md): typed topics, `createPubSub` in Yoga's shape, `pipe` / `filter` / `map`, cancellation, coming from Yoga or Apollo.
- [File uploads](./guide/uploads.md): the multipart request spec, `GraphQLFile`, limits, the CSRF header, memory cost, coming from Yoga or graphql-upload.
- [Limits and caches](./guide/limits-and-caches.md): parse limits, parse and validation caches, the `KeyValueCache` contract.
- [Security: CSRF, origins, introspection](./guide/security.md): the CSRF header, `sameOrigin`, WebSocket origin, `introspection` and `suggestions`.
- [Trusted documents and persisted queries](./guide/trusted-documents.md): manifests (Relay, codegen, Apollo), `documentId`, APQ, strict mode, error codes.
- [Rate limiting fields](./guide/rate-limiting.md): `fieldRateLimit`, aliases and fragments counted, `single`, keys and IPv6, stores, 429.
- [Telemetry](./guide/telemetry.md): spans for requests, parse, validate and operations, resolver spans, propagation, the optional peer.
- [Production](./guide/production.md): what `NODE_ENV=production` changes, a recommended configuration, proxies, shutdown, health checks and a checklist.
- [Testing: `execute` and the test client](./guide/testing.md): in-process execution, `@softistx/graxia/testing`.
- [Ready for agents](./guide/agent.md): `@softistx/graxia/agent`, `@needs` / `@constraint` / `@errors`, `printSchemaFor`, `lintDescriptions`, the `fix` contract.
- [Errors: exposed, masked, correlation ids](./guide/errors.md): `exposedError`, `onUnexpected`, `maskError`.

## Help

- [Troubleshooting](./troubleshooting.md): every error message, why it happens and the fix.
- [Troubleshooting: schema and resolvers](./troubleshooting-schema.md), [plugins and context](./troubleshooting-plugins.md), [request limits](./troubleshooting-limits.md), [subscriptions](./troubleshooting-subscriptions.md), [HTTP, execute and testing](./troubleshooting-http.md), [security](./troubleshooting-security.md), [rate limits and telemetry](./troubleshooting-rate-limits.md): the topic pages.
- [Troubleshooting: file uploads](./troubleshooting-uploads.md): every upload message and its fix.

## What is next

- [Roadmap](./roadmap.md): what you get now, what is next and what is not planned.
