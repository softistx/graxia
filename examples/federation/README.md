# federation

A federated shop on `@softistx/graxia-router`: three subgraphs (`users`, `products`, `reviews`) behind one
router. Private, not published: it is a worked example, and its spec is the proof that each part works.

## What it shows

| Part                     | Where                                                                  | What it shows                                                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subgraphs                | `src/subgraphs/{users,products,reviews}.ts` and their `.graphql` files | `createSubgraphSchema` over SDL files, `@key` entities with batched `__resolveReferences`, `reviews` adding `reviews` to the `User` and `Product` that other subgraphs own |
| In-process router        | `src/shop.ts`                                                          | `createRouter({ subgraphs })` composes the supergraph at start and calls each app through its `fetch`, with no port                                                        |
| A query across all three | `src/shop.test.ts`                                                     | `product { price reviews { author { name } } }` reads products, reviews and users in one operation                                                                         |
| A subscription           | `reviews.graphql`, `src/shop.test.ts`                                  | `Subscription.reviewAdded` is owned by `reviews`; each event is completed by `users` (`author`) and `products` (`product`)                                                 |
| Signed calls             | `src/shop.ts`, `src/subgraphs/*.ts`                                    | `keys` on the router and `subgraphAuth` on every subgraph: a call the router did not sign is refused                                                                       |
| MCP                      | `src/shop.ts`, `src/operations.ts`                                     | `routerMcp` serves the supergraph to an agent; each persisted operation is a typed tool that runs through the router                                                       |
| Config and `dev`         | `graxia-router.config.ts`                                              | a typed config, and `graxia-router dev` running the three subgraphs as processes, composing from their SDL files and recomposing on each change                            |
| A deployable process     | `src/main.ts`                                                          | the shop served with `/healthz` and `/readyz`, MCP on its own port, and a drain on `SIGTERM`                                                                               |

## Prerequisite

The example imports the packages' `dist`, so build first, at the repository root:

```sh
bun install && bun run build
```

## Run, test, typecheck

```sh
cd examples/federation
bun run test        # the spec: no port, no process
bun run typecheck
```

### In one process

```sh
bun run start       # API on :4000 (PORT), MCP on :4010 (MCP_PORT)
```

```sh
curl localhost:4000/graphql -H 'content-type: application/json' \
  -d '{"query":"{ product(id: \"p1\") { name price reviews { body author { name } } } }"}'
# {"data":{"product":{"name":"Keyboard","price":90,"reviews":[{"body":"Great feel.","author":{"name":"Ada"}}]}}}

curl localhost:4000/readyz   # {"status":"ready"}
```

Point an MCP client at it: `claude mcp add --transport http shop http://localhost:4010/mcp`.

### As processes, in watch

```sh
bun run dev         # graxia-router dev: users :4001, products :4002, reviews :4003, router :4000
```

Edit a `.graphql` file under `src/subgraphs`: the router composes again, and a composition error prints
with its file, line and fix while the last good supergraph keeps serving. Stop with Ctrl-C.

## Keys

The subgraphs and the router share one signing key. Outside production they fall back to a public example
key (`EXAMPLE_KEY` in `src/subgraphs/keys.ts`); set `SUBGRAPH_SECRET` (32 bytes or more,
`openssl rand -base64 48`) to use your own, and `NODE_ENV=production` refuses to start without it. The
[production guide](../../packages/core/docs/guide/production.md#federation-the-router-in-production) has
rotation, probes and drain.

Outside `NODE_ENV=production` the signing key is public (`EXAMPLE_KEY`): anyone can sign a call. The example
binds every interface; an `/mcp` endpoint outside the example needs `auth` or `can`, since it lets an agent
run queries.

## Files

- `src/subgraphs/` the three subgraphs, their SDL, and the signing key helper.
- `src/shop.ts` the router, the MCP server and the subgraphs, composed in process.
- `src/shop.test.ts` the spec.
- `src/main.ts` serves the shop; `src/serve-subgraph.ts` serves one subgraph (what `dev` starts).
- `src/operations.ts` the persisted operations that become MCP tools.
- `graxia-router.config.ts` the config of `graxia-router dev`.
