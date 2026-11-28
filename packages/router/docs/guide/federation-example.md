# A worked example: three subgraphs and a router

The repository's `examples/federation` is a small shop run as one federated API. It lives in the repository, not in the installed
package, and is private: only org members with a checkout can run it. This page says what it holds, so you can rebuild each part in your own project.

## Layout

| Part     | What it is                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| users    | `User` with `@key(fields: "id")`, `Query.me`, `Query.user`                                                                               |
| products | `Product` with `@key(fields: "id")`, `Query.product`, `Query.products`                                                                   |
| reviews  | `Review`, `Query.latestReview`, `Mutation.addReview`, `Subscription.reviewAdded(productId)`, and `reviews` added to `User` and `Product` |
| the shop | `createRouter({ subgraphs, keys, health: true })` over the three apps, plus `routerMcp` with persisted operations                        |

Each subgraph is an SDL file and a factory that returns a graxia instance: `createSubgraphSchema(sdl, { resolvers })`
with `__resolveReferences` for its entities, and `subgraphAuth` when a key is given. The router takes the
three instances as `subgraphs`, composes them at start and calls each through its own `fetch`, with no
port. See [in-process subgraphs](./in-process-subgraphs.md).

## What it shows

- **A query across all three**: `product { price reviews { author { name } } }` reads products, reviews and
  users in one operation, one `_entities` call per type.
- **A subscription**: `reviewAdded` belongs to reviews; each event is completed by users (`author`) and
  products (`product`). See [federated subscriptions](./federated-subscriptions.md).
- **Signed calls**: the router signs with `keys`, each subgraph checks with `subgraphAuth`, and a call
  the router did not sign is refused. See [router security](./router-security.md).
- **MCP**: `routerMcp` serves the supergraph to an agent; each persisted operation is a typed tool. See
  [MCP over the supergraph](./mcp.md).
- **A config and `dev`**: `graxia-router.config.ts` names the subgraph urls and their SDL files, and
  `graxia-router dev` runs the three subgraphs as processes and the router in watch. See [the CLI](./cli.md),
  [dev](./dev.md) and [the config file](./config.md).

## Run it

From a checkout of the repository (the example is not in the installed package), build once, then:

```sh
bun install && bun run build
cd examples/federation
bun run test     # the spec: no port, no process
bun run start    # one port, :4000: /graphql, /healthz, /readyz and /mcp
bun run dev      # graxia-router dev: subgraphs on :4001 to :4003, router on :4000
```

## The production profile

Read once when `createRouter` runs, the router masks errors (core's `maskErrors`, `true` unless set to
`false`, whatever `NODE_ENV` says) and turns explain off; with `NODE_ENV=production` it also hides suggestions and refuses introspection (core's own default); `/healthz` and `/readyz` answer on the router's own
`serve`. The router's spec runs the same router in both profiles side by side. See
[errors and masking](./errors.md) and the federation section of core's production guide
(`node_modules/@softistx/graxia/docs/guide/production.md`).

## The key rule

The example signs calls with a public key outside production, so it runs with no setup. That key is not a
secret: a deployment sets `SUBGRAPH_SECRET` (32 bytes or more, `openssl rand -base64 48`), and with
`NODE_ENV=production` the example refuses to start without it. Never reuse the example key.
