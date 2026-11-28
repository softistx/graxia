---
'@softistx/graxia-router': minor
---

`router.serve({ routes })` mounts extra routes, such as `/mcp` from `routerMcp`, on the router's own port, next to `/graphql`, `/healthz` and `/readyz`, and keeps the `graphql-transport-ws` upgrade, so one port serves HTTP, SSE and WebSocket subscriptions plus MCP. `routes` is Bun's `routes` option. A route on a path of the router (its `path`, its health probes), or a wildcard or parameter route that covers one, is refused with a `GraxiaConfigError` naming it. The MCP guide's one-port snippet now uses it instead of `Bun.serve({ routes, fetch: router.fetch })`, which has no `websocket` handler and breaks subscriptions. New exported types: `RouterServeOptions` and `ServeRoutes`.
