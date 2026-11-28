# MCP over the supergraph

`routerMcp(router, options)` serves the router's supergraph to an AI agent over the Model Context Protocol, from the `@softistx/graxia-router/mcp` subpath. It builds a `createMcp` (`node_modules/@softistx/graxia-mcp/docs/guide/getting-started.md`) server over the supergraph's public schema, and each tool call runs through the router: the plan, the subgraphs, the plugins, the limits and the trusted documents apply as they do to an HTTP request. When the supergraph changes, the tools follow.

## Install

`@softistx/graxia-mcp` is an optional peer of the router, imported only by this subpath. A router that does not serve MCP never loads it.

```sh
bun add @softistx/graxia-router @softistx/graxia @softistx/graxia-mcp graphql
```

## Serve it

```ts
import { createRouter } from '@softistx/graxia-router';
import { routerMcp } from '@softistx/graxia-router/mcp';

const router = createRouter({ supergraph: { file: 'supergraph.graphql' } });
const mcp = routerMcp(router, {
	name: 'shop',
	operations: { documents: await Bun.file('operations.json').json() },
});

router.serve({
	port: 4000,
	routes: { '/mcp': (request, server) => mcp.fetch(request, { server }) },
});
```

One port then serves `/graphql` (HTTP, server-sent events and `graphql-transport-ws` subscriptions), the `health` probes if they are on, and `/mcp`. `routes` is Bun's `routes` option (a handler, a method map such as `{ POST: handler }`, or a `Response`); the router keeps its socket upgrade, so subscriptions work on that port. A route on a path of the router (`/graphql`, or its `path`, and the health paths), or a wildcard or parameter route that covers one, is refused with a `GraxiaConfigError`: mount `/mcp` and other routes on their own paths.

Do not build the server yourself with `Bun.serve({ routes, fetch: router.fetch })`: it has no `websocket` handler, so subscriptions over `graphql-transport-ws` stop working on that port. If you must own the server, pass `websocket: router.websocket` and send upgrades through `router.isUpgrade` and `router.upgrade`.

The second argument of `mcp.fetch` is the server context: `{ server }` hands `can` and `auth` the Bun server, so they can read the client's address (`server.requestIP(request)`) for an allow-list or a rate limit. Leave it out when nothing reads it. It is the same as in `createMcp` (`node_modules/@softistx/graxia-mcp/docs/guide/getting-started.md`).

`routerMcp` takes every option of `createMcp` (`name`, `can`, `auth`, `operations`, `mutations`, `genericTools`, `onError`, origins…) and three more: `operations` may be a function of the supergraph, `tags` and `drainMs`. Point an MCP client at the endpoint: `graphql_schema` and `graphql_query` are there, and one typed tool per persisted operation.

The returned object is an `Mcp` (`fetch`, `metadata`, `metadataPath`, `dispose`) with three additions:

| Member         | What it is                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`        | resolves when the tools of the first supergraph are built; rejects with a `RouterMcpError` when they cannot be, or with the router's own error when `router.ready` rejects |
| `supergraphId` | the id of the supergraph the tools serve now (`undefined` before `ready`)                                                                                                  |
| `refresh()`    | rebuilds the tools now if the router serves another supergraph, and tries a failed one again                                                                               |

## A tool across subgraphs

An agent does not know the subgraphs. A tool such as `product_reviews` (`query ProductReviews($id: ID!) { product(id: $id) { name reviews { body } } }`) reads `Product` from one subgraph and `reviews` from another: the router plans it as it plans the same operation over HTTP, a router plugin sees each subgraph call, and the tool's result is the one answer. The same goes for `graphql_query`.

## When the supergraph changes

`createMcp` reads the schema once, so a changed supergraph gets a new `createMcp` instance: the router's tools are rebuilt, never patched. Each set of tools is bound to the router generation it was built for: its calls run on that generation's own executor and count in that generation's drain, as an HTTP request does, so a call never meets a schema other than the one its tool was listed against. The server follows the router's active supergraph on the first request after a swap (a [reload](./supergraph-and-hot-reload.md), a watched file, a recomposition under `graxia-router dev`); call `refresh()` right after `router.reload()` to hear a failure at once.

```ts
await router.reload();
const outcome = await mcp.refresh(); // { id, changed, error? }
```

- **The tool list changes with the supergraph.** Give `operations` as a function to bring a manifest per supergraph: it is called with each supergraph the tools are built for.

  ```ts
  routerMcp(router, {
  	name: 'shop',
  	operations: (supergraph) => ({ documents: manifestFor(supergraph.id) }),
  });
  ```

  `manifestFor` is yours: here `const manifestFor = (id: string) => manifests[id] ?? {}`, a map from supergraph id to a persisted-operations manifest (the argument also carries `sdl`, which a function can read instead). The snippet is a fragment of the setup above.

- **A supergraph the tools cannot be built for fails closed.** A persisted operation that no longer validates against the new schema, or a `tags` function that throws, fails the build. The tools of the previous supergraph are stopped, not kept: a stale tool list would not carry what the new supergraph changes (a `@tag` added to a field, say), and its gate would let a call through. The endpoint answers `503` with a JSON-RPC error whose `data.code` is `MCP_SWAP_FAILED` and `data.fix` says what to do (see [the 503 body](#the-503-body)); the failure is reported once to `onError` (default: `console.error`; `false` is silent), not at each request; `refresh()` returns the `RouterMcpError` as `error`, with no `id`, and `supergraphId` is `undefined`. Calls already running finish on their own generation. `refresh()`, once the operations are fixed, or the next supergraph the router swaps to, brings the endpoint back. The failed supergraph is not tried again before that.
- **No tools at start.** When the first supergraph cannot be served, `ready` rejects with `MCP_START_FAILED`, the endpoint answers `503` the same way, and `refresh()` tries again.
- **The old tools drain.** A request that started on the tools of a replaced supergraph finishes on them; they are disposed of after `drainMs` (default 30 000 ms, as the router's `reload.drainMs`). `dispose()` ends them at once.
- **`drainMs` and `reload.drainMs` are two timers.** The MCP `drainMs` bounds how long the old tools stay open; the router's `reload.drainMs` bounds how long the old generation waits for its requests, and aborts the ones still running after it plus a 1 s grace. Neither reads the other. If the router's is the shorter, a tool call still running when it fires fails on the old generation, whatever the MCP `drainMs` says. Keep `drainMs` no longer than `reload.drainMs`, and set both above the slowest tool call if you change either; the defaults are equal (30 000 ms).
- **`router.dispose()` disposes of the MCP server too.** `routerMcp` registers its teardown on the router: `await router.dispose()` (or `await using router`) stops the tools, the ones still draining included, before the router closes, and the endpoint answers `503` from then on. No order is needed: `mcp.dispose()` by hand, before or after the router's, is safe and runs once.

## The 503 body

When there are no tools to serve (before the first build, after a failed build, after `dispose()`), `fetch` answers `503` with a JSON-RPC error:

```json
{
	"jsonrpc": "2.0",
	"id": null,
	"error": {
		"code": -32000,
		"message": "The MCP tools of supergraph 1a2b3c4d are stopped: supergraph 5e6f7a8b cannot be served as tools. …",
		"data": {
			"code": "MCP_SWAP_FAILED",
			"fix": "Fix the persisted operations … then call mcp.refresh(). …"
		}
	}
}
```

`data.code` is `MCP_SWAP_FAILED` or `MCP_START_FAILED`; `data.fix` is the `fix` of the `RouterMcpError`. After `dispose()` there is no failure to report, so the 503 has a `data.fix` (a generic retry line) and no `data.code`, as it does when `router.ready` rejects (below). The `message` follows `maskErrors`: on a masked router (the default) it is a generic line (`The MCP server cannot serve the current supergraph. The details are in the router logs.`), because the full message embeds the cause (an operation name, a field, a `tags` error) that an MCP client has no business reading; the detail is in the `RouterMcpError` reported to `onError`. On an unmasked router (`maskErrors: false`, `graxia-router dev`) the `message` is the full one shown above. When `router.ready` itself rejects (the supergraph cannot be read or composed), `mcp.ready` rejects with the router's own error, not a `RouterMcpError`, and `fetch` answers a generic `503` with no `data.code`: fix the router first.

## A router not made by `createRouter`

`routerMcp` follows the supergraph through a handle that only the router `createRouter` returns carries. Given anything else (a wrapper, a spread copy, a mock, a plain `createGraxia` instance), `routerMcp(...)` itself does not throw: `ready`, `fetch` and `refresh()` reject with a `GraxiaConfigError`, and `metadata()` throws it synchronously (`routerMcp needs a router made by createRouter: this object does not expose the generation it serves.`) instead of answering `503`. (`fetch` after `dispose()` still answers the `503`, the router's shape not being checked then.) Pass the router as `createRouter` returned it; see [troubleshooting](../troubleshooting.md#routermcp-needs-a-router-made-by-createrouter-this-object-does-not-expose-the-generation-it-serves).

## What an agent never sees

- **`@inaccessible`** is removed from the router's public schema, so it is absent from `graphql_schema`, and `graphql_query` refuses a field that uses it. It cannot be turned back on from MCP.
- **`@tag`** is kept, and `tags` makes it a permission `can` is asked for:

  ```ts
  routerMcp(router, {
  	name: 'shop',
  	tags: true, // `@tag(name: "staff")` is the permission `tag:staff`
  	can: (request) => (permission) =>
  		permission === 'tag:staff' && request.headers.get('x-role') === 'staff',
  });
  ```

  `tags` can instead be a function that gives the permission of a tag, or `undefined` to leave that tag alone: `tags: (tag) => (tag === 'internal' ? 'staff' : undefined)`. A field or a type with a tag the caller is not granted is hidden from `graphql_schema` and refused by `graphql_query`, exactly like `@needs(permission:)`. A tag is read on an object type, an interface or a field; the router's own schema is not touched. Without `tags`, tags are only tags.

## Trusted documents

The router's `trustedDocuments` apply to the tools. In `strict` mode the generic `graphql_query` tool is not listed, and the typed tools run the manifest's documents, as `createMcp` does (`node_modules/@softistx/graxia-mcp/docs/guide/operations.md`).

## Errors

| Code               | When                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `MCP_SWAP_FAILED`  | a new supergraph cannot be served as tools; the previous tools are stopped and the endpoint answers 503 |
| `MCP_START_FAILED` | the first supergraph cannot be served as tools; the endpoint answers 503                                |

Both are `RouterMcpError` (`code`, `supergraphId`, `previousId`, `fix`). A router not made by `createRouter` is a `GraxiaConfigError`, not one of these codes. See [troubleshooting](../troubleshooting.md#the-mcp-tools-of-supergraph-id-are-stopped-supergraph-id-cannot-be-served-as-tools).
