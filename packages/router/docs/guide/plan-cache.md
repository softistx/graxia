# Plan record, plan cache and spans

The router plans an operation as it executes it, step by step. This page covers what it keeps of that
plan: the **plan record** a plugin reads, `router.explain()` that returns it without fetching anything,
the **plan cache** and its warm-up, and the **spans** the router emits on `@softistx/telemetry`.

- [The plan record](#the-plan-record)
- [`router.explain`](#routerexplain)
- [The plan cache](#the-plan-cache)
- [A shared store](#a-shared-store)
- [Warm-up](#warm-up)
- [Explain over HTTP](#explain-over-http)
- [What the cache is for](#what-the-cache-is-for)
- [What is written to the store](#what-is-written-to-the-store)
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
| `planned`       | on a cache hit, the whole plan, known before the first call (a store's late answer is ignored once it started)           |

A step has the meaning of [`onPlan`](./router-plugins.md#onplan): a root step fetches root fields from one
subgraph, an entity step completes the objects one subgraph returned with fields of others. `dependsOn`
lists the earlier step whose answer the step needs, found from the subgraph the objects came from; it is
approximate, since the router plans each object as it meets it. `startedAt` is in milliseconds after the
operation's first call, and `status` is `'error'` for a call that failed or answered errors. `fetches[].error`
holds the subgraph's raw message, as the subgraph sent it: log it, but do not show it to a client.

`planned` is made on stand-in data, with placeholder variables and the first possible type of each
abstract field. A document whose `@include` or `@skip` depends on a variable is planned as if the variable
were `false`, so for such a document `planned` can differ from what a real request ran; `steps` is always
what really ran. Read `steps` for what happened and `planned` for a document without conditional parts.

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

`router.explain({ document, variables?, operationName? })` returns the plan of a query or a mutation
without sending any request to a subgraph, with the same input as `execute`. `router.explain(text)` is the
short form for a document with nothing else. Use it in a test, a debugging route or a CI check:

```ts
const plan = await router.explain('{ latestReview { body author { name } } }');
plan.steps.map((s) => `${s.kind} ${s.typeName} -> ${s.fetches.join(',')}`);
// ['root Query -> reviews', 'entity User -> users']

// The same input as execute: a variable and the operation to plan.
await router.explain({
	document:
		'query Reviews($withAuthor: Boolean!) { latestReview { body author @include(if: $withAuthor) { name } } } query Other { me { id } }',
	variables: { withAuthor: false },
	operationName: 'Reviews',
});
```

The router runs the document through the same planner as a request, with stand-in data in place of the
subgraphs' answers: one object for an object field, one element for a list, the first value of an enum,
and a placeholder for a scalar. `explain` is therefore a plan, not a run: no `onPlan` hook of yours sees
it, no hook around a call runs, and `fetches` is empty.

- A conditional part (`@include`, `@skip`) plans with the `variables` you give; a required variable you do
  not give gets a placeholder, so `if: $flag` plans as `false`. A plan made with variables is not cached
  (`cache: 'off'`).
- With no variables the plan is read from the plan cache, and a plan made is kept in its memory. It goes to
  the shared store only for a document the router has served twice.
- `explain` goes through core's parse limits (`maxTokens`), as a request does, so a very large document is
  refused.
- **Guard a debugging route.** `explain` plans any text it is given and its answer shows the supergraph's
  topology (subgraph names, types, fields). Expose it only behind your own authentication, never on a public
  route.
- A document that does not validate against the supergraph, one with several operations and no
  `operationName`, and a subscription reject with a `GraxiaConfigError` that starts `router.explain:`.
  See [troubleshooting](../troubleshooting.md#routerexplain-the-document-is-not-valid-against-the-supergraph-graxiaconfigerror).

## The plan cache

Each request is looked up in the plan cache before it runs; its `PlanRecord` then has `cache: 'hit'` and
the whole plan in `planned`. A miss runs as it always did. The router counts each document it serves and, once
a document has been seen twice, plans it in the background, one plan at a time, so the next request hits.
At most 20 plans wait at once: a flood of different documents is not planned. A request never waits for a plan
nor for the store: it reads the memory cache only. When the shared store answers before the operation starts
executing, the record is updated with the plan it found; an answer that comes later is ignored, so `cache` and
`planned` (and the `graxia.plan.cache` span attribute) do not change once the first call has begun.

The key holds the supergraph's identity, the hash of the document and the operation name:

```text
graxia:plan:<supergraph id>:<sha256 of the normalized document>:<operation name>
```

- The document is printed by `graphql`, so whitespace, commas and comments never tell two documents apart.
- Another `operationName` over the same document is another key.
- A swap changes the supergraph id, so a plan made for the previous supergraph is never read again: there
  is nothing to invalidate. Old plans age out of the memory cache (`max`, `ttlMs`) and the store's `ttlMs`.

A stored plan is the JSON of its steps (`{ "v": 1, "steps": [...] }`). Anything else under a key is a miss:
a corrupt value, another version, or steps whose shape is wrong (a `kind` other than `root` or `entity`, names
that are not strings, a `dependsOn` that is not an earlier step). A store is shared, so what it returns is
checked, not trusted.

The default is an in-memory LRU of 500 plans living one hour. `planCache: false` turns the cache, and the
warm-up with it, off; the plan record and `explain` still work.

```ts
// `supergraph` is the SDL of your composed supergraph, or `{ file }` / `{ url }`, as for any router.
createRouter({
	supergraph: { file: './supergraph.graphql' },
	planCache: false,
});
```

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
		keyPrefix: 'billing:plan:', // routers of one store but another supergraph family
	},
});
```

The store needs `get`, `set` and `delete`. `keyPrefix` (default `graxia:plan:`) starts every key the router
writes, the hot list included; give each family of routers its own when they share one store.
A store that fails or does not answer within 100 ms costs a miss, never a request: the router goes on
with its memory cache. See the Redis recipe (`node_modules/@softistx/graxia-redis/docs/guide/redis.md#plan-cache-for-the-router`).

## Warm-up

A new generation would start with no plan cached for its supergraph. The router counts the documents it
serves and, after a cold start and after each swap, plans the hottest ones again for the new supergraph:

- It re-plans the `top` most used documents (20 by default). A document the new supergraph no longer
  accepts is skipped.
- A swap waits for it at most `budgetMs` (2000 by default). Past that the swap goes ahead and the warm-up
  finishes in the background; a swap is never held longer.
- With a shared `store`, the hot list is written to it at each swap (and every 30 seconds), so a router
  that starts cold learns what the others served and plans it in the background, without delaying `ready`.
  See [what is written to the store](#what-is-written-to-the-store).

`warmup: false` turns it off; `warmup: { top, budgetMs }` sets both. A document is re-planned only if it was
seen at least twice.

```ts
createRouter({
	supergraph,
	planCache: { warmup: { top: 50, budgetMs: 1000 } },
});
createRouter({ supergraph, planCache: { warmup: false } });
```

The budget is checked between two documents: a swap goes ahead as soon as it is spent, and the document being
planned then finishes in the background.

## Explain over HTTP

`router.explain` plans a document without running it. To see the plan of a request that really ran, with its calls
and their durations, turn on `explain` and send `x-graxia-explain: 1`:

```ts
const router = createRouter({ supergraph, explain: true });
```

```sh
curl -s localhost:4000/graphql -H 'content-type: application/json' -H 'x-graxia-explain: 1' \
  -d '{"query":"{ latestReview { body author { name } } }"}'
```

```json
{
	"data": { "latestReview": { "body": "…", "author": { "name": "…" } } },
	"extensions": {
		"queryPlan": {
			"supergraph": "9f2c…",
			"operationName": null,
			"cache": "miss",
			"fields": [
				{
					"type": "Query",
					"field": "latestReview",
					"subgraphs": ["reviews"],
					"step": 0
				},
				{
					"type": "Review",
					"field": "author",
					"subgraphs": ["users"],
					"step": 1
				}
			],
			"fetches": [
				{
					"order": 1,
					"subgraph": "reviews",
					"transport": "http",
					"startMs": 0,
					"durationMs": 3.4,
					"status": "ok"
				},
				{
					"order": 2,
					"subgraph": "users",
					"transport": "http",
					"startMs": 3.9,
					"durationMs": 2.1,
					"status": "ok"
				}
			],
			"totalMs": 6
		}
	}
}
```

`fields` lists each field of the plan with the subgraphs fetched for it and its plan `step`; `fetches` lists the
calls in the order they started (`startMs` counts from the first call; a failed call has `status: "error"` and an
`error`). It is built from the [plan record](#the-plan-record), so `cache` and `step` mean what they mean there.

A failed call's `error` follows [`forwardSubgraphErrors`](./router.md): `verbatim` (the default of an unmasked router, `maskErrors: false`)
carries the failure's message, `coded` only its error code
(`SUBGRAPH_TIMEOUT`, `SUBGRAPH_UNAVAILABLE`, the code the subgraph answered, or `SUBGRAPH_ERROR`), since a message can
name an internal subgraph URL.

The extension is added only when all three hold: the `explain` option is on, core's `maskErrors` is `false` (`graxia-router dev` sets it), and
the request has the header `x-graxia-explain: 1`. A result that streams (`@defer`, `@stream`) and a subscription
get none. `graxia-router dev` turns the option on, and GraphiQL's Explain tab reads it (see [dev](./dev.md#graphiql-in-dev)).
A masked router (the default outside `dev`) never answers it: do not rely on it for monitoring, use [spans](#spans-and-trace-context).

## What the cache is for

The cache feeds the **plan record** and `router.explain`: a hit gives a plugin `planned` before the first
call, and `explain` answers without planning again. It does **not** speed up execution: the router still
plans each step as it meets it, so a request costs the same with a hit as with a miss. Turn the cache on for
the record, for `explain` and for the warm-up, not as a performance feature.

## What is written to the store

With a `store`, the router writes two kinds of value, both under `keyPrefix`:

| Key                                        | Value                                                                                    | Written                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `<keyPrefix><supergraph id>:<hash>:<name>` | the steps of one plan, as JSON, with the cache's `ttlMs`; no variables, no document text | for a document seen at least twice              |
| `<keyPrefix>hot`                           | the hot list: the normalized text, operation name and hit count of up to 100 documents   | at each swap and every 30 seconds, with `ttlMs` |

The hot list holds a document's text so that a cold router can plan it. A document with an inline literal
(a string, a number, a list or an object in the text, such as `user(id: "u1")`) may carry a value of its own,
so it is **never** put in the hot list: write such values as variables. A text over 10,000 characters is
never written either. Plans themselves hold names only, so
they are keyed by a hash and hold nothing of the request. A document seen once is never written, so a flood
of different documents does not fill the store. Everything read back from the store is checked and capped
(a text over 10,000 characters, a count that is not finite and a malformed step are dropped).

## Spans and trace context

When `@softistx/telemetry` is installed (an optional peer, as for graxia), the router emits two spans per
operation, under the operation's own:

| Span                       | Kind     | Attributes                                                                                                                                    |
| -------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `graphql.router.plan`      | internal | `graxia.supergraph.id`, `graphql.operation.name`, `graxia.plan.cache` (`hit`, `miss`, `off`), `graxia.plan.steps`                             |
| `graphql.subgraph.request` | client   | `graxia.subgraph.name`, `graxia.subgraph.status` (`ok`, `error`), `graxia.subgraph.transport`, `graxia.subgraph.attempt`, `graxia.plan.cache` |

Variables, headers and the document text are never span attributes.

A `graphql.subgraph.request` span is a child of its operation's plan span and carries the cache outcome of
the plan. A retry is a span of its own. The `telemetry` option is core's: `{ instance }` picks the
`Telemetry`, and `telemetry: false` turns the router's spans off with core's.

The router sets the `traceparent` header of each call from its span, so the subgraph's spans join the
trace. Nothing is sent for a trace that is not sampled.

```ts
import { createTelemetry } from '@softistx/telemetry';

const instance = createTelemetry('router', { exporters: [] /* yours */ });

createRouter({ supergraph, telemetry: { instance } }); // spans on this Telemetry
createRouter({ supergraph, telemetry: false }); // no span, no traceparent
```

A subgraph that runs graxia with the same `@softistx/telemetry` continues the trace from the `traceparent`
header on its own. Install **one** copy of `@softistx/telemetry` in the router: with two copies the router's
spans and its calls do not share a parent.

| Transport | How the context reaches the subgraph                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| HTTP      | the `traceparent` header of the `POST`                                                                                   |
| SSE       | the same header, on the request that opens the stream                                                                    |
| WebSocket | the header of the upgrade request. `connection_init` carries no trace context: its payload is the subgraph's token alone |

## Options

`planCache` is `false` or:

| Option      | Type                           | Default                       | What it does                                                      |
| ----------- | ------------------------------ | ----------------------------- | ----------------------------------------------------------------- |
| `store`     | `KeyValueCache<string>`        | memory only                   | Shares the plans and the hot list between routers.                |
| `max`       | `number`                       | `500`                         | Plans the memory cache holds; the least recently used goes first. |
| `ttlMs`     | `number`                       | `3_600_000`                   | How long a plan lives, in memory and in the store.                |
| `warmup`    | `false \| { top?, budgetMs? }` | `{ top: 20, budgetMs: 2000 }` | The warm-up after a cold start and a swap.                        |
| `keyPrefix` | `string`                       | `'graxia:plan:'`              | Starts every key written to the store; non-empty.                 |

Each number is a whole number of at least 1, else `createRouter` throws a `GraxiaConfigError` that names it
(see [troubleshooting](../troubleshooting.md#plancachettlms-must-be-a-whole-number-of-at-least-1-graxiaconfigerror)).
