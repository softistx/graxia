# MCP over the supergraph

`routerMcp(router, options)` serves the router's supergraph to an AI agent over the Model Context Protocol, from the `@softistx/graxia-router/mcp` subpath. It builds a [`createMcp`](../../../mcp/docs/guide/getting-started.md) server over the supergraph's public schema, and each tool call runs through the router: the plan, the subgraphs, the plugins, the limits and the trusted documents apply as they do to an HTTP request. When the supergraph changes, the tools follow.

## Install

`@softistx/graxia-mcp` is an optional peer of the router, imported only by this subpath. A router that does not serve MCP never loads it.

```sh
bun add @softistx/graxia-mcp @modelcontextprotocol/sdk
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

Bun.serve({
	routes: { '/mcp': (request) => mcp.fetch(request) },
	fetch: router.fetch,
});
```

`routerMcp` takes every option of `createMcp` (`name`, `can`, `auth`, `operations`, `mutations`, `genericTools`, `onError`, origins…) and three more: `operations` may be a function of the supergraph, `tags` and `drainMs`. Point an MCP client at the endpoint: `graphql_schema` and `graphql_query` are there, and one typed tool per persisted operation.

The returned object is an `Mcp` (`fetch`, `metadata`, `metadataPath`, `dispose`) with three additions:

| Member         | What it is                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `ready`        | resolves when the tools of the first supergraph are built; rejects with a `RouterMcpError` when they cannot be |
| `supergraphId` | the id of the supergraph the tools serve now (`undefined` before `ready`)                                      |
| `refresh()`    | rebuilds the tools now if the router serves another supergraph, and tries a failed one again                   |

## A tool across subgraphs

An agent does not know the subgraphs. A tool such as `product_reviews` (`query ProductReviews($id: ID!) { product(id: $id) { name reviews { body } } }`) reads `Product` from one subgraph and `reviews` from another: the router plans it as it plans the same operation over HTTP, a router plugin sees each subgraph call, and the tool's result is the one answer. The same goes for `graphql_query`.

## When the supergraph changes

`createMcp` reads the schema once, so a changed supergraph gets a new `createMcp` instance: the router's tools are rebuilt, never patched. The server follows the router's active supergraph on the first request after a swap (a [reload](./supergraph-and-hot-reload.md), a watched file, a recomposition under `graxia-router dev`); call `refresh()` right after `router.reload()` to hear a failure at once.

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

- **A supergraph the tools cannot be built for keeps the previous tools.** A persisted operation that no longer validates against the new schema fails the build. The previous instance keeps serving, `refresh()` returns the `RouterMcpError` as `error` (code `MCP_SWAP_FAILED`), and it is reported to `onError` (default: `console.error`; `false` is silent) once, not at each request. The router itself serves the new supergraph meanwhile, so a request that reaches it through an old tool runs there. The failed supergraph is not tried again until `refresh()` is called or the router swaps to another one.
- **No tools at start.** When the first supergraph cannot be served, `ready` rejects with `MCP_START_FAILED`, the endpoint answers `503` with a JSON-RPC error, and `refresh()` tries again.
- **The old tools drain.** A request that started on the tools of a replaced supergraph finishes on them; they are disposed of after `drainMs` (default 30 000 ms, as the router's `reload.drainMs`).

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

The router's `trustedDocuments` apply to the tools. In `strict` mode the generic `graphql_query` tool is not listed, and the typed tools run the manifest's documents, as [`createMcp` does](../../../mcp/docs/guide/operations.md).

## Errors

| Code               | When                                                                        |
| ------------------ | --------------------------------------------------------------------------- |
| `MCP_SWAP_FAILED`  | a new supergraph cannot be served as tools; the previous tools keep serving |
| `MCP_START_FAILED` | the first supergraph cannot be served as tools; the endpoint answers 503    |

Both are `RouterMcpError` (`code`, `supergraphId`, `previousId`, `fix`). See [troubleshooting](../troubleshooting.md#the-mcp-tools-stay-on-supergraph-id-supergraph-id-cannot-be-served-as-tools).
