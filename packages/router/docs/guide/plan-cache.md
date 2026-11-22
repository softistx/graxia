# Plan record, plan cache and spans

The router plans an operation as it executes it, step by step. This page covers what it keeps of that
plan: the **plan record** a plugin reads, `router.explain()` that returns it without fetching anything,
the **plan cache** and its warm-up, and the **spans** the router emits on `@softistx/telemetry`.

- [The plan record](#the-plan-record)
- [`router.explain`](#routerexplain)
- [The plan cache](#the-plan-cache)
- [A shared store](#a-shared-store)
- [Warm-up](#warm-up)
- [Spans and trace context](#spans-and-trace-context)
- [Options](#options)

## The plan record

A `PlanRecord` is the plan of one operation and, for a real request, the trace of its calls:

| Field           | Holds                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `supergraph`    | the id of the supergraph the plan was made for                                                                           |
| `operationName` | the operation's name, `null` when it has none                                                                            |
| `cache`         | `'hit'`, `'miss'`, or `'off'` (the plan cache is disabled, or an explain with variables of its own)                      |
| `steps`         | the steps met so far: `index`, `kind` (`'root'` or `'entity'`), `typeName`, `subgraph`, `fields`, `fetches`, `dependsOn` |
| `fetches`       | the calls made so far, in the order they started: `subgraph`, `transport`, `startedAt`, `durationMs`, `status`, `error?` |
| `planned`       | on a cache hit, the whole plan, known before the first call                                                              |

A step has the meaning of [`onPlan`](./router-plugins.md#onplan): a root step fetches root fields from one
subgraph, an entity step completes the objects one subgraph returned with fields of others. `dependsOn`
lists the earlier step whose answer the step needs, found from the subgraph the objects came from; it is
approximate, since the router plans each object as it meets it. `startedAt` is in milliseconds after the
operation's first call, and `status` is `'error'` for a call that failed or answered errors.

A plugin reads the record with `planRecordOf(state)`, from any hook that runs inside the operation:
`onPlan`, `onSubgraphRequest`, `onSubgraphResponse`, `onSubgraphError`, and the after-hook of `onExecute`.
It is a copy of the record as it stands, so keep it where you need it.

```ts
import { defineRouterPlugin, planRecordOf } from '@softistx/graxia-router';

export const slowPlans = defineRouterPlugin({
	name: 'slow-plans',
	onExecute:
		({ state }) =>
		() => {
			const record = planRecordOf(state);
			const slowest = Math.max(
				0,
				...(record?.fetches.map((f) => f.durationMs) ?? []),
			);
			if (slowest > 500) console.warn(record?.steps, record?.fetches);
		},
});
```

`onResponse` runs with the request's own state, which holds no record. A subscription has none either.

## `router.explain`

`router.explain(document, variables?, { operationName? })` returns the plan of a query or a mutation
without sending any request to a subgraph. Use it in a test, a debugging route or a CI check:

```ts
const plan = await router.explain('{ latestReview { body author { name } } }');
plan.steps.map((s) => `${s.kind} ${s.typeName} -> ${s.fetches.join(',')}`);
// ['root Query -> reviews', 'entity User -> users']
```

The router runs the document through the same planner as a request, with stand-in data in place of the
subgraphs' answers: one object for an object field, one element for a list, the first value of an enum,
and a placeholder for a scalar. `explain` is therefore a plan, not a run: no `onPlan` hook of yours sees
it, no hook around a call runs, and `fetches` is empty.

- A conditional part (`@include`, `@skip`) plans with the `variables` you give; a required variable you do
  not give gets a placeholder, so `if: $flag` plans as `false`. A plan made with variables is not cached
  (`cache: 'off'`).
- With no variables the plan is read from the plan cache, and a plan made is stored in it.
- A document that does not validate against the supergraph, one with several operations and no
  `operationName`, and a subscription reject with a `GraxiaConfigError` that starts `router.explain:`.
  See [troubleshooting](../troubleshooting.md#routerexplain-the-document-is-not-valid-against-the-supergraph-graxiaconfigerror).

## The plan cache

Each request is looked up in the plan cache before it runs; its `PlanRecord` then has `cache: 'hit'` and
the whole plan in `planned`. A miss runs as it always did, and plans the document again in the background,
one at a time, so the next request hits. The cache never makes a request wait for a plan.

The key holds the supergraph's identity, the hash of the document and the operation name:

```text
graxia:plan:<supergraph id>:<sha256 of the normalized document>:<operation name>
```

- The document is printed by `graphql`, so whitespace, commas and comments never tell two documents apart.
- Another `operationName` over the same document is another key.
- A swap changes the supergraph id, so a plan made for the previous supergraph is never read again: there
  is nothing to invalidate. Old plans age out of the memory cache (`max`, `ttlMs`) and the store's `ttlMs`.

A stored plan is the JSON of its steps (`{ "v": 1, "steps": [...] }`). Anything else under a key, such
as a corrupt value or another version, is a miss.

The default is an in-memory LRU of 500 plans living one hour. `planCache: false` turns the cache, and the
warm-up with it, off; the plan record and `explain` still work.

```ts
createRouter({
	supergraph,
	planCache: { max: 1000, ttlMs: 10 * 60_000 },
});
```

## A shared store

`store` is any `KeyValueCache<string>` from `@softistx/graxia`. Routers that share a store share their
plans, and a router that starts cold finds them. The memory cache stays in front of it.

```ts
import { redisCache } from '@softistx/graxia-redis';

createRouter({
	supergraph,
	planCache: {
		store: redisCache({ url: process.env.REDIS_URL, prefix: 'router:' }),
	},
});
```

A store that fails or does not answer within 100 ms costs a miss, never a request: the router goes on
with its memory cache. See the [Redis recipe](../../../redis/docs/guide/redis.md#plan-cache-for-the-router).

## Warm-up

A new generation would start with no plan cached for its supergraph. The router counts the documents it
serves and, after a cold start and after each swap, plans the hottest ones again for the new supergraph:

- It re-plans the `top` most used documents (20 by default). A document the new supergraph no longer
  accepts is skipped.
- A swap waits for it at most `budgetMs` (2000 by default). Past that the swap goes ahead and the warm-up
  finishes in the background; a swap is never held longer.
- With a shared `store`, the hot list is written to it at each swap (and every 30 seconds), so a router
  that starts cold learns what the others served and plans it in the background, without delaying `ready`.

`warmup: false` turns it off; `warmup: { top, budgetMs }` sets both.

## Spans and trace context

When `@softistx/telemetry` is installed (an optional peer, as for graxia), the router emits two spans per
operation, under the operation's own:

| Span                       | Kind     | Attributes                                                                                                                                    |
| -------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `graphql.router.plan`      | internal | `graxia.supergraph.id`, `graphql.operation.name`, `graxia.plan.cache` (`hit`, `miss`, `off`), `graxia.plan.steps`                             |
| `graphql.subgraph.request` | client   | `graxia.subgraph.name`, `graxia.subgraph.status` (`ok`, `error`), `graxia.subgraph.transport`, `graxia.subgraph.attempt`, `graxia.plan.cache` |

A `graphql.subgraph.request` span is a child of its operation's plan span and carries the cache outcome of
the plan. A retry is a span of its own. The `telemetry` option is core's: `{ instance }` picks the
`Telemetry`, and `telemetry: false` turns the router's spans off with core's.

The router sets the `traceparent` header of each call from its span, so the subgraph's spans join the
trace. Nothing is sent for a trace that is not sampled.

| Transport | How the context reaches the subgraph                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| HTTP      | the `traceparent` header of the `POST`                                                                                   |
| SSE       | the same header, on the request that opens the stream                                                                    |
| WebSocket | the header of the upgrade request. `connection_init` carries no trace context: its payload is the subgraph's token alone |

## Options

`planCache` is `false` or:

| Option   | Type                           | Default                       | What it does                                                      |
| -------- | ------------------------------ | ----------------------------- | ----------------------------------------------------------------- |
| `store`  | `KeyValueCache<string>`        | memory only                   | Shares the plans and the hot list between routers.                |
| `max`    | `number`                       | `500`                         | Plans the memory cache holds; the least recently used goes first. |
| `ttlMs`  | `number`                       | `3_600_000`                   | How long a plan lives, in memory and in the store.                |
| `warmup` | `false \| { top?, budgetMs? }` | `{ top: 20, budgetMs: 2000 }` | The warm-up after a cold start and a swap.                        |

Each number is a whole number of at least 1, else `createRouter` throws a `GraxiaConfigError` that names it.
