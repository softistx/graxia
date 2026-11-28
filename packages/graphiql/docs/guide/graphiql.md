# GraphiQL

`graphiql()` is a graxia plugin that serves the GraphiQL 6 page from the GraphQL endpoint itself.

```ts
import { createGraxia } from '@softistx/graxia';
import { graphiql } from '@softistx/graxia-graphiql';

// `schema` is the one from the core quick start
const graxia = createGraxia({ schema, plugins: [graphiql()] });
graxia.serve({ port: 3000 });
```

Install it as a normal dependency (`bun add @softistx/graxia-graphiql`): the plugin is off in production by
default, so it can stay in `dependencies`; the bundle costs disk only.

Looking for Apollo Sandbox? See [its guide](./apollo-sandbox.md); the two cannot be enabled together.

## Options in one snippet

```ts
graphiql({
	title: 'My API',
	defaultQuery: '{ __typename }',
	// Rendered into the HTML: no secret here.
	headers: { 'x-tenant': 'demo' },
	shouldPersistHeaders: true,
	// Serve it in production too, behind the host's own auth (see the end of this page).
	enabled: true,
	// Dev only, both off by default: the Explain tab and the composition error overlay.
	explain: true,
	devEvents: '/__graxia/dev/events',
});
```

## Serving model

The plugin answers in `onRequest`, on whatever path the host mounted graxia on; no extra route is
needed.

- **The page**: a `GET` whose `Accept` includes `text/html` and that has no `query`, `extensions` or
  `documentId` parameter. The HTML has no inline script and no inline config: a
  `<div id="graphiql" data-config="…">` (the JSON, attribute-escaped), a stylesheet and a module
  script.
- **The assets**: `GET <same path>?graphiql-asset=<file>`. Only the names the build manifest lists are
  served; anything else (`../`, a slash, an encoded dot, an unlisted file) is a 404.
- Everything else, a `POST`, a JSON `GET`, a WebSocket upgrade, is untouched.

Browsers send neither request with a CSRF header. The plugin declares `csrfExempt` (see
core's Security guide (`node_modules/@softistx/graxia/docs/guide/security.md#exempting-a-plugins-own-get-requests`)) for
exactly these two shapes of `GET`, and answers them itself. It needs `@softistx/graxia` 0.4 or later
(`api.transports` too). The `Origin` check stays on: with `csrf.sameOrigin`, a cross-site or
foreign-`Origin` request for the page is refused like any other request, and a same-origin
navigation passes. An exempt request no plugin answers is refused as before.

## Content security policy

| Directive                 | Value                                       |
| ------------------------- | ------------------------------------------- |
| `default-src`             | `'none'`                                    |
| `script-src`              | `'self'`                                    |
| `style-src`               | `'self' 'unsafe-inline'`                    |
| `img-src`, `font-src`     | `'self' data:`                              |
| `connect-src`             | `'self'`, plus `ws(s)://<host>` with `'ws'` |
| `worker-src`              | `'self'`                                    |
| `frame-ancestors`         | `'none'`                                    |
| `base-uri`, `form-action` | `'none'`                                    |

GraphiQL writes inline styles at run time (Monaco injects its own), so styles need `'unsafe-inline'`; scripts do not.
The editors are Monaco: it runs the editor, JSON and GraphQL language features in three module workers
served from the page's own origin, hence `worker-src 'self'` (no `blob:`, no `'unsafe-eval'`). The
page also sends `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
Nothing is loaded from another origin: the build bundles GraphiQL, React, the GraphQL parser and the
subscription clients, Monaco and its three workers into hashed files.

## Assets and caching

`dist/assets/` holds `main-<hash>.js`, `main-<hash>.css`, the three `worker-<editor|json|graphql>-<hash>.js`, their `.gz` variants and `manifest.json`.
Assets are served with `Cache-Control: public, max-age=31536000, immutable` (the name carries the
hash), the right `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; connect-src 'self'` (on script and worker responses), and the gzip variant with
`Content-Encoding: gzip` and `Vary: Accept-Encoding` when the client accepts it. The main script is 6.1 MB raw (1.70 MB gzip), the stylesheet 1.05 MB raw (434 KB gzip, the editor
font is inlined) and the three workers 0.31, 0.44 and 0.72 MB raw (97, 134 and 215 KB gzip): 2.58 MB gzip
in all, loaded by a development page only.

## Upgrading from 0.4

`@softistx/graxia-graphiql` 0.5 ships GraphiQL 6 (Monaco editors in place of CodeMirror). The options
are unchanged. What changes for you:

- **The page's CSP allows same-origin workers** (`worker-src 'self'`, it was `'none'`). If a proxy or
  an app overrides the page's `Content-Security-Policy`, it must allow `worker-src 'self'`, or the editors
  lose completion and validation.
- **GraphiQL 4 tabs and history in local storage may not carry over.**
- **The browsers are GraphiQL's `defaults` browserslist**, and the bundle is about 3.5 times heavier.
- **History, Query Builder and Collections are GraphiQL 6's default tabs.** The Explain tab appears only with `explain: true`.
- **The page uses GraphiQL's `transport` API.** The response pane shows the status, the time and the size of each
  response. Queries and mutations are sent as `POST` only: the page sends no `OPTIONS` discovery request and never a
  `GET` or `QUERY`.

## Explain tab and error overlay

Two development aids, both off by default. Under `graxia-router dev` (`node_modules/@softistx/graxia-router/docs/guide/dev.md#graphiql-in-dev`)
the router switches both on for you.

- `explain: true` adds an **Explain** tab. The page then sends `x-graxia-explain: 1` with every request, and the tab
  shows the `extensions.queryPlan` of the operation you run: the subgraph per field, the fetch order and the
  durations as a small waterfall. It needs a router with its `explain` option on (see
  explain over HTTP (`node_modules/@softistx/graxia-router/docs/guide/plan-cache.md#explain-over-http`)); against any other endpoint
  the tab says there is no plan. The header goes on every request, the schema introspection included; the plan is
  taken from the single response of the operation you run. A streamed answer (`@defer`, `@stream`), a subscription,
  a batch or a failed or stopped run shows none (each run resets the tab), and the introspection leaves the tab as it was.
- `devEvents: '<path>'` opens an `EventSource` on that same-origin path and shows each composition `error` event as
  a dismissable overlay (code, message, file and line, fix). It clears on `recovered` or `reloaded`. The
  value must be a path starting with one `/` (never `//` or a URL, so the stream stays on the page's origin);
  anything else throws a `GraxiaConfigError` at startup. `false` forces it off.

An explicit option always beats what the router tells the plugin, so `explain: false` keeps the tab off under `dev`.

Neither changes the [content security policy](#content-security-policy): the stream is `connect-src 'self'`, and the
two panels are part of the same script and stylesheet (about 6 KB raw, 2.4 KB gzip more).

## `@defer` and `@stream`

GraphiQL sends `Accept: application/json, multipart/mixed`, and a query with `@defer` or `@stream` streams its
payloads into the response pane as they arrive. This needs `@softistx/graxia` 0.4 or later: older versions answered
`INCREMENTAL_NOT_SUPPORTED` because JSON was listed first. See core's
incremental delivery (`node_modules/@softistx/graxia/docs/guide/incremental.md#which-accept-gets-what`). `incremental: false` on
`createGraxia` turns it off.

## Subscriptions

The plugin reads the instance's `subscriptions.ws` and `subscriptions.sse` in `setup` (core's
`api.transports`), so there is nothing to set: `'ws'` if the WebSocket is on (core's default), else
`'sse'` if SSE is on, else `false`. Set `subscriptions` only to force one:

- `'sse'`: subscriptions are sent as a `POST` and read as `text/event-stream`, the
  graphql-sse distinct connections mode core speaks. The editor's headers go with the subscription, and stopping
  it (or closing the tab) aborts the request.
- `'ws'`: graphql-transport-ws on the same path; the CSP gains the same-host `ws(s)://` origin.
- `false`: queries and mutations only. Running a subscription fails with `graxia: this endpoint has no
  subscription transport (subscriptions are off)` (see [troubleshooting](../troubleshooting.md#graxia-this-endpoint-has-no-subscription-transport-subscriptions-are-off)).

## Behind a proxy or on a sub-path

Asset links are relative (`?graphiql-asset=…`), so a sub-path works as long as the proxy keeps the
query string and does not rewrite the response's CSP. A proxy that sets its own
`Content-Security-Policy` can block the page (see [troubleshooting](../troubleshooting.md)).

## Deciding per request

`enabled` also takes a function `(request: Request) => boolean`. It is called for each `GET` the
explorer would answer (the page and its assets), and `false` falls through to the endpoint's normal
answer, exactly as `enabled: false` does. Use it when your dev flag is not `NODE_ENV`:

```ts
const myDevFlag = Bun.env['APP_ENV'] === 'dev';

createGraxia({ schema, plugins: [graphiql({ enabled: () => myDevFlag })] });
// or per caller: enabled: (request) => request.headers.get('x-staff') === '1'
```

The function must return `true` to serve: anything else, a `Promise` from an `async` function included, keeps the page closed. A function that throws is an unexpected error: the request answers 403 (no CSRF header) or a masked 500 (with it), and core reports it through `onUnexpected`.

The default stays `NODE_ENV !== 'production'`, so **an unset `NODE_ENV` serves the page**. Any value
that is neither a boolean nor a function throws a `GraxiaConfigError` at startup. A function counts as
enabled for the "two explorers" check, so disable the other one with `false`.

## Enabling it in production

`enabled: true` serves the page whatever `NODE_ENV` is. It is a risk: the page itself is harmless,
but it invites schema exploration, and the schema is only visible when introspection is on (core turns
it off in production). Keep it behind your own authentication, or leave it development only.
