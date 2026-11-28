# Roadmap

Where `@softistx/graxia-graphiql` is going, as what you get. A direction, not a commitment.

## Now

- **Moving to the `@softistx` scope** — the package is now `@softistx/graxia-graphiql` (it was `@graxia/graphiql`). Same code and API; replace the dependency and the imports (migration guide: `node_modules/@softistx/graxia/docs/guide/migrating-from-graxia-scope.md`). The old name is deprecated.

- **Explain tab and composition error overlay** — `explain` adds an Explain tab with the router's query plan (subgraph per field, fetch order, durations); `devEvents` shows composition errors from the dev event stream as a dismissable overlay. Both off by default, on under `graxia-router dev`; the CSP is unchanged. See [the guide](./guide/graphiql.md#explain-tab-and-error-overlay).

## Not planned

- A CDN build of GraphiQL (the Apollo Sandbox option is the only explorer that loads from a CDN).

## Shipped

### Next patch

- **GraphiQL `transport` API** — the page no longer uses the deprecated `fetcher`: the response pane shows status, time and size, no `OPTIONS` request is sent (`POST` only), SSE subscriptions keep the editor's headers and stop cleanly, and with subscriptions off a subscription says so (`graxia: this endpoint has no subscription transport`). The Explain tab now shows the plan of the operation you run, taken from its single response; a subscription, a stream, a batch or a failed run shows none. The CSP is unchanged (graxia#347).

### 0.5.0

- **GraphiQL 6** — Monaco editors (completion and diagnostics from the schema), History, Query Builder and Collections tabs next to Explain. The page's CSP now allows same-origin workers (`worker-src 'self'`). See [the guide](./guide/graphiql.md#upgrading-from-04).

### 0.1.0

- **GraphiQL page** — GraphiQL 4 bundled for a strict CSP, no CDN, development only; the
  subscription transport is detected from the instance. See [the guide](./guide/graphiql.md).
- **Apollo Sandbox** — `apolloSandbox()`, Apollo's embeddable Sandbox on the endpoint, with a CSP
  naming only Apollo's two hosts, development only by default. See [the guide](./guide/apollo-sandbox.md).
