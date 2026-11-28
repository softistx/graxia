# Router plugins

A router plugin is a graxia plugin with five more hooks, the **phases** only a router has: the supergraph
it serves, the steps of an operation's plan, and each call to a subgraph. `defineRouterPlugin` builds one,
and `createRouter` takes it in `plugins`, beside plain graxia plugins and Envelop plugins.

Every hook of `definePlugin` (`node_modules/@softistx/graxia/docs/guide/plugins.md`) is still there (`onRequest`,
`onContext`, `onExecute`…), and the rules are the same: hooks run in plugin order, a hook may return an
after-hook, and one typed state is shared by every hook of a request.

- [A first plugin](#a-first-plugin)
- [The phases](#the-phases)
- [Order](#order)
- [Per-request state](#per-request-state)
- [`onSupergraph`](#onsupergraph)
- [`onPlan`](#onplan)
- [`onSubgraphRequest`](#onsubgraphrequest)
- [`onSubgraphResponse`](#onsubgraphresponse)
- [`onSubgraphError`](#onsubgrapherror)
- [When a hook throws](#when-a-hook-throws)
- [`setup` and `onDispose`](#setup-and-ondispose)
- [Graxia plugins and Envelop plugins](#graxia-plugins-and-envelop-plugins)
- [Limits](#limits)

## A first plugin

It passes the request's trace id to every subgraph, and logs how long each call took:

```ts
import { createStateKey } from '@softistx/graxia';
import { createRouter, defineRouterPlugin } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const traceKey = createStateKey<string>('trace');

const tracing = defineRouterPlugin({
	name: 'tracing',
	// A hook of every graxia plugin: runs once per HTTP request.
	onRequest({ request, state }) {
		state.set(
			traceKey,
			request.headers.get('x-trace-id') ?? crypto.randomUUID(),
		);
	},
	// A router phase: runs once per call to a subgraph.
	onSubgraphRequest({ subgraph, headers, state }) {
		headers.set('x-trace-id', state.require(traceKey));
		const started = performance.now();
		return ({ error }) => {
			const ms = Math.round(performance.now() - started);
			console.log(subgraph, `${ms} ms`, error ? 'failed' : 'ok');
		};
	},
});

const router = createRouter({ supergraph, plugins: [tracing] });
router.serve({ port: 4000 });
```

A plugin that requires something from the context uses the curried form, like `definePlugin`, and
`createRouter` checks that the host or an earlier plugin provides it:

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

export const perTenant = defineRouterPlugin<{ tenant: string }>()({
	name: 'per-tenant',
	onPlan({ context, subgraph }) {
		console.log(context.tenant, 'plans a fetch from', subgraph);
	},
});
```

## The phases

| Phase                | Runs                                                              | Awaited | Reads                                                          | Can                                                              |
| -------------------- | ----------------------------------------------------------------- | ------- | -------------------------------------------------------------- | ---------------------------------------------------------------- |
| `onSupergraph`       | at start and at each reload, before the swap; outside any request | yes     | the supergraph: `id`, `sdl`, `schema`, `subgraphs`, `previous` | refuse the supergraph (at start or at a reload) by throwing      |
| `onPlan`             | per step of an operation's plan, before the step's fetches        | no      | the step: `kind`, `typeName`, `subgraph`, `fieldNodes`         | observe; fail the whole step by throwing                         |
| `onSubgraphRequest`  | per call to a subgraph, before it is sent                         | yes     | the call: `subgraph`, `url`, `document`, `variables`, headers  | change the headers, replace `fetch`, answer in place (`respond`) |
| `onSubgraphResponse` | per call a subgraph answered with a GraphQL response              | yes     | `status`, `headers`, `result`, `durationMs`                    | replace the result (`setResult`)                                 |
| `onSubgraphError`    | per call that failed                                              | yes     | the `SubgraphError`, `attempt`, `operationType`                | send it again (`retry`), answer in place (`setResult`)           |

`onPlan`, `onSubgraphRequest`, `onSubgraphResponse` and `onSubgraphError` belong to an operation: their
payload has the operation's `state`. `onSupergraph` belongs to no request and has none.

The payload of each phase is an exported type, for a hook written apart from its plugin:
`OnSupergraphPayload`, `OnPlanPayload`, `OnSubgraphRequestPayload`, `OnSubgraphResponsePayload` and
`OnSubgraphErrorPayload`; `SubgraphFetch` is the type of what sends a call (`fetch`, `setFetch`).

One query that needs two subgraphs runs, in this order:

```text
onPlan (root, Query, reviews)        its after-hook
onSubgraphRequest (reviews)
    the call
onSubgraphResponse (reviews)         or onSubgraphError
after-hooks of onSubgraphRequest
onPlan (entity, User, from reviews)  its after-hook
onSubgraphRequest (users)
    …
```

Calls to different subgraphs run concurrently when the plan allows it, so the phases of two calls may
interleave. The start-up reads of `{ _service { sdl } }`, when the router composes its `subgraphs`, run no
phase: there is no operation yet.

Every router runs its own built-ins around each call (`router:propagate`, and `router:sign` with `keys`),
so every call goes through the phases, whether or not a plugin of yours hooks one.

## Order

The order is core's. In each phase the hooks run `enforce: 'pre'` plugins first, then the others, then
`enforce: 'post'` ones, in the order of `plugins` inside a group. After-hooks run in reverse order.

The router's own built-ins are not sorted with your plugins. In `onSubgraphRequest`, `router:propagate`
runs first, before every plugin of yours, and `router:sign` runs last, after every one: see
[plugins and the built-ins](./router-security.md#plugins-and-the-built-ins).

What ends a stage early:

- `respond` in `onSubgraphRequest` ends it: the hooks of later plugins do not run, the call is not sent,
  and neither `onSubgraphResponse` nor `onSubgraphError` runs. The after-hooks already returned still run.
- In `onSubgraphError`, the first hook that calls `retry()` or `setResult()` ends the stage.
- In `onSubgraphResponse` every hook runs; when several call `setResult`, the last one wins, and
  `result` reads the result as it stands.

The router's own plugins (see [the guide](./router.md#the-routers-own-plugins)) hook core stages only, and
run after yours there; the two built-ins above wrap the router phases.

## Per-request state

The `state` of a phase is the `RequestState` (`node_modules/@softistx/graxia/docs/guide/plugins.md#per-request-state`) of
the operation: what `onRequest`, `onContext` or any earlier hook wrote under a key is read in the phases,
and what a phase writes is read by the later phases and by the core after-hooks of the same operation.

```ts
import { createStateKey } from '@softistx/graxia';
import { defineRouterPlugin } from '@softistx/graxia-router';

const callsKey = createStateKey<string[]>('subgraph-calls');

export const callCount = defineRouterPlugin({
	name: 'call-count',
	onSubgraphRequest({ state, subgraph }) {
		state.set(callsKey, [...(state.get(callsKey) ?? []), subgraph]);
	},
	onExecute({ state }) {
		// The after-hook of onExecute: every call of the operation was made.
		return () => {
			state.responseHeaders.set(
				'x-subgraph-calls',
				String(state.get(callsKey)?.length ?? 0),
			);
		};
	},
});
```

Two operations never share a state, and the operations of one batch each have their own. Keep what must
outlive a request (a cache, a circuit breaker) in the plugin's closure, not in the state.

## `onSupergraph`

Runs once per supergraph the router is about to serve, after every plugin's `setup` and before any
request. It is awaited: `router.ready` resolves once every hook returned, and requests wait for it.

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

export const announce = defineRouterPlugin({
	name: 'announce',
	async onSupergraph({ id, schema, subgraphs, previous }) {
		const fields = Object.keys(schema.getQueryType()?.getFields() ?? {});
		console.log(
			`supergraph ${id.slice(0, 12)}`,
			subgraphs.map((subgraph) => `${subgraph.name} at ${subgraph.url}`),
			`${fields.length} query fields`,
			previous ? `replaces ${previous.id.slice(0, 12)}` : 'first load',
		);
	},
});
```

| Field       | What it is                                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | the SHA-256 of the supergraph SDL, in hexadecimal                                                                                                          |
| `sdl`       | the supergraph SDL, as given or as composed at start                                                                                                       |
| `schema`    | the public API schema, the one `router.schema` returns: no `join__` type, no `@inaccessible` field                                                         |
| `subgraphs` | `{ name, url }` per subgraph; an in-process app has the url the router calls it on, `http://graxia.local<path>` (`http://graxia.local/graphql` by default) |
| `previous`  | the supergraph this one replaces: absent at the first load, set at each reload (see below)                                                                 |

The hook runs at the first load, with no `previous`, and again for each supergraph that replaces it
([hot reload](./supergraph-and-hot-reload.md)), with the one it replaces as `previous`. It runs while the
new supergraph is built, before it serves: a hook that throws refuses it and the old one keeps serving.

At start, a hook that throws fails the start: `router.ready` rejects with a `GraxiaPluginError` that names the
plugin, and requests answer a 500, as for a `setup` that throws. At a reload the same error refuses the new
supergraph: the old one keeps serving and the error reaches `onUnexpected`. The hook runs while the next
generation is built, so it can see a supergraph that never serves, when `dispose()` abandons the reload. See
[troubleshooting](../troubleshooting.md#plugin-registry-failed-during-setup-its-onsupergraph-hook-threw-).

## `onPlan`

The router plans an operation as it executes it, step by step. `onPlan` runs once per step, before the
fetches of the step:

- A **root** step: fields of `Query` or `Mutation` fetched from one subgraph. `subgraph` is that
  subgraph, `fieldNodes` the root fields as they are sent to it. An operation that reads two subgraphs at
  its root has two root steps.
- An **entity** step: objects of a type one subgraph returned, completed by others. `typeName` is the
  entity's type, `subgraph` the subgraph the objects **came from**, and `fieldNodes` the client's field
  whose objects the step completes. It is reported once per operation, client field, type and source
  subgraph, however many objects it completes, and only when it fetches something.

The after-hook receives the subgraphs the step fetches:

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

export const planLog = defineRouterPlugin({
	name: 'plan-log',
	onPlan({ kind, typeName, subgraph, fieldNodes }) {
		const fields = fieldNodes.map((node) => node.name.value).join(', ');
		return ({ subgraphs }) => {
			console.log(
				kind === 'root'
					? `${typeName}.${fields}: fetched from ${subgraph}`
					: `${typeName} of ${fields}: from ${subgraph}, completed by ${subgraphs.join(', ')}`,
			);
		};
	},
});
```

For `{ latestReview { body author { name } } }`, with reviews in one subgraph and user names in another:

```text
Query.latestReview: fetched from reviews
User of author: from reviews, completed by users
```

`onPlan` is **synchronous**: planning does not wait for a hook. A hook that returns a promise is refused
(`async onPlan` does not compile, and at run time it throws
[this error](../troubleshooting.md#plugin-slow-onplan-must-be-synchronous-it-returned-a-promise)). Do
asynchronous work in `onSubgraphRequest`.

`context` is the operation's context, typed with what the plugin requires and adds.

### The plan record

`planRecordOf(state)` returns the `PlanRecord` of the operation: its supergraph, operation name, whether
the plan came from the [plan cache](./plan-cache.md) (`cache`), the steps met so far and the calls made
so far, in order, with their durations and status. Read it in `onPlan`, `onSubgraphRequest`,
`onSubgraphResponse`, `onSubgraphError` and the after-hook of `onExecute`; `onResponse` runs with the
request's own state, which holds no record. `planned`, on a cache hit, is the plan made on stand-in data with
placeholder variables: a document whose `@include` or `@skip` depends on a variable is planned as if the
variable were `false`, so `planned` may differ from what ran for it; `steps` is what ran. `fetches[].error`
holds the subgraph's raw message. The same record, without the calls, is what
[`router.explain`](./plan-cache.md#routerexplain) returns, and `explain` runs none of your hooks.

## `onSubgraphRequest`

Runs before each call. The payload:

| Field           | What it is                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `subgraph`      | the subgraph's name, as composed                                                                                                                                         |
| `url`           | the endpoint the default `fetch` calls                                                                                                                                   |
| `document`      | the operation sent to the subgraph, as a `DocumentNode`                                                                                                                  |
| `variables`     | its variables                                                                                                                                                            |
| `operationType` | `query` or `mutation`                                                                                                                                                    |
| `body`          | the JSON text the call sends, read-only: what the router's token covers                                                                                                  |
| `headers`       | the headers of the call, a `Headers` to change in place: `content-type`, `accept`, `x-request-id` and the [forwarded headers](./router-security.md) are set              |
| `signal`        | aborted by the router's timeout, or when the client leaves; for a subscription also by the opening timeout and by the upstream closing, and a reopening gets a fresh one |
| `attempt`       | `1` for the first call, `2` for the first retry                                                                                                                          |
| `state`         | the operation's state                                                                                                                                                    |
| `fetch`         | what sends the call if no later hook replaces it                                                                                                                         |
| `setFetch(fn)`  | replaces what sends the call; read `fetch` first to wrap it                                                                                                              |
| `respond(r)`    | answers in place of the subgraph and ends the stage                                                                                                                      |

The body of the call is fixed once the hooks run: changing `document` or `variables` is not possible.
When the router has `keys`, its token is set by the router's last built-in, after the hook of every
plugin (`enforce: 'post'` included) and again on each retry, so no hook reads or replaces it: see
[plugins and the built-ins](./router-security.md#plugins-and-the-built-ins).

The timeout of the call (`subgraphTimeoutMs`) starts when the call is sent: the time the hooks take is
not counted.

A cache answers with `respond`, and stores what the subgraph gave in the after-hook:

```ts
import { print } from 'graphql';
import {
	defineRouterPlugin,
	type SubgraphResult,
} from '@softistx/graxia-router';

const cached = new Map<string, SubgraphResult>();

export const queryCache = defineRouterPlugin({
	name: 'query-cache',
	onSubgraphRequest({ subgraph, document, variables, operationType, respond }) {
		if (operationType !== 'query') return;
		const key = `${subgraph}\n${print(document)}\n${JSON.stringify(variables)}`;
		const hit = cached.get(key);
		if (hit) return respond(hit);
		return ({ result }) => {
			if (result && !result.errors) cached.set(key, result);
		};
	},
});
```

The after-hook receives `{ result, error, retried }`: the result when there is one (the subgraph's, or
the one a hook gave), what the call failed with when it failed, and whether it is about to be sent again.
With a retry, the request hooks and their after-hooks run once per attempt.

`setFetch` wraps the transport, for example to send the calls of one subgraph elsewhere:

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

export const canary = defineRouterPlugin({
	name: 'canary',
	onSubgraphRequest({ subgraph, fetch, setFetch }) {
		if (subgraph !== 'reviews') return;
		setFetch((_url, init) =>
			fetch('http://reviews-canary.internal:4002/graphql', init),
		);
	},
});
```

A `fetch` that throws, or answers something that is not a GraphQL response, fails the call like the
default one: `onSubgraphError` runs with `SUBGRAPH_UNAVAILABLE` or `SUBGRAPH_BAD_RESPONSE`.

## `onSubgraphResponse`

Runs when the subgraph answered a GraphQL response, whatever its HTTP status and whether it holds `errors`
or not. The payload has `subgraph`, the `status` and `headers` of the response, the `result`
(`{ data, errors? }`), `durationMs` (from the call being sent to its body being read), `state`, and
`setResult`.

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

export const slowCalls = defineRouterPlugin({
	name: 'slow-calls',
	onSubgraphResponse({ subgraph, status, durationMs, result }) {
		if (durationMs > 500)
			console.warn(
				`${subgraph} answered ${status} in ${Math.round(durationMs)} ms`,
				result.errors?.length ?? 0,
				'errors',
			);
	},
});
```

A result given with `setResult` (or with `respond`, or in `onSubgraphError`) is treated like the
subgraph's: its `errors` are forwarded or masked by the
[same rules](./errors.md#errors-a-subgraph-returns), with the subgraph's name.

## `onSubgraphError`

Runs when the call failed: the subgraph could not be reached, did not answer in time, or answered
something that is not a GraphQL response. `error` is the [`SubgraphError`](./errors.md#calls-that-fail)
(`code`, `subgraph`, `status`, `cause`). An error **in** a GraphQL response is not a failed call: read
`result.errors` in `onSubgraphResponse`.

- `retry()` sends the call again and ends the stage. Every phase runs again for the new attempt.
- `setResult(result)` answers in place of the subgraph and ends the stage.
- A hook that does neither leaves the error to the next hook; when none decides, the error stands, and the
  client reads it [as without plugins](./errors.md#calls-that-fail).

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

export const retryQueries = defineRouterPlugin({
	name: 'retry-queries',
	async onSubgraphError({ error, attempt, operationType, retry }) {
		// A mutation may have been applied before the call failed.
		if (operationType !== 'query') return;
		if (error.code === 'SUBGRAPH_BAD_RESPONSE' || attempt >= 3) return;
		await Bun.sleep(50 * 2 ** (attempt - 1));
		retry();
	},
});
```

A call is sent `MAX_SUBGRAPH_ATTEMPTS` times in all (5: the first call and four retries at most), so a
plugin that always retries cannot loop. Past that `retry()` is ignored: the hook that called it has not
decided, so the later `onSubgraphError` hooks still run and can still answer with `setResult`; when none
does, the error stands.

A client that leaves is not a failure of the subgraph: `onSubgraphError` does not run for it.

## When a hook throws

- In `onPlan`, `onSubgraphRequest`, `onSubgraphResponse`, `onSubgraphError` or an after-hook, what is
  thrown fails the fields that needed the call, as a resolver's error would. An
  `exposedError` (`node_modules/@softistx/graxia/docs/guide/errors.md`) reaches the client with its code; anything else is
  masked (`Unexpected error.`) and handed to `onUnexpected`. The other subgraphs' data is still returned.
- A throw in `onPlan` fails the whole step, and none of its fetches is made. For an entity step, the
  hook still ran once: the fields the step would have fetched fail in **every** object it completes, each
  with the same error.
- The after-hooks already returned by earlier plugins still run. Those of `onSubgraphRequest` receive the
  error (`done.error`); an `onPlan` after-hook receives `{ subgraphs }` as usual, and no error.
- In `onSupergraph`, it fails the start, or refuses the new supergraph at a reload (see [above](#onsupergraph)).

```ts
import { exposedError } from '@softistx/graxia';
import { defineRouterPlugin } from '@softistx/graxia-router';

declare function overQuota(subgraph: string): boolean;

export const quota = defineRouterPlugin({
	name: 'quota',
	onSubgraphRequest({ subgraph }) {
		if (overQuota(subgraph))
			throw exposedError('RATE_LIMITED', `Too many calls to ${subgraph}.`, {
				fix: 'Retry in a minute.',
			});
	},
});
```

## `setup` and `onDispose`

A plugin's `setup` runs once, when the router starts, and its `onDispose` once, when the router is
disposed of (`router.dispose()`, or `await using`), after the requests in flight have drained. A router
may serve several supergraphs in its life ([hot reload](./supergraph-and-hot-reload.md)); this still holds:
only `onSupergraph` runs again for a new one.
`onDispose` runs in reverse plugin order, for the plugins whose `setup` completed.

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

declare function openPool(): Promise<{ close(): Promise<void> }>;

let pool: { close(): Promise<void> } | undefined;

export const pooled = defineRouterPlugin({
	name: 'pooled',
	async setup() {
		pool = await openPool();
	},
	async onDispose() {
		await pool?.close();
	},
});
```

## Graxia plugins and Envelop plugins

`plugins` takes them side by side, in one order:

```ts
import { definePlugin } from '@softistx/graxia';
import { fromEnvelop } from '@softistx/graxia-envelop';
import { createRouter, defineRouterPlugin } from '@softistx/graxia-router';

declare const supergraph: string;

const audit = definePlugin({
	name: 'audit',
	onExecute: ({ args }) => console.log(args.operationName),
});
const envelop = fromEnvelop([
	{
		onExecute() {
			console.log('an Envelop plugin sees the execution at the router');
		},
	},
]);
const stamp = defineRouterPlugin({
	name: 'stamp',
	onSubgraphRequest: ({ headers }) => headers.set('x-via', 'router'),
});

const router = createRouter({ supergraph, plugins: [audit, envelop, stamp] });
router.serve({ port: 4000 });
```

A graxia plugin and an Envelop plugin hook the router's own request (parse, validate, execute); they do
not see the calls to the subgraphs. Only a router plugin's phases do.

An Envelop plugin that replaces the execute function must pass on the `contextValue` it was given: the
phases find the operation's state there. Without it, every router fails the call (its built-ins need the state); see
[troubleshooting](../troubleshooting.md#a-subgraph-call-was-made-without-the-context-of-its-operation-so-the-router-cannot-forward-its-headers-or-run-its-plugins).

## Limits

- A subscription runs `onSubgraphRequest` once, when it opens, `onSubgraphResponse` for each event and `onSubgraphError` on failure; a `retry()` is ignored. The payload's `transport` says `'http'`, `'sse'` or `'ws'`. For a subscription `durationMs` is the time since the previous event (since the opening for the first). Over `ws` there is no `fetch` call: `fetch` is the router's transport for the call and `setFetch` has no effect on the socket (the upgrade is not sent through it), while `headers` set in `onSubgraphRequest` are sent on the upgrade request, except the token, which moves to the `connection_init` payload. See [federated subscriptions](./federated-subscriptions.md).
- `onPlan` observes; it cannot change which subgraph a step fetches.
- `document` and `variables` of a call cannot be changed.
- The entity steps are read from the planner the router is built on. Should a future version of it move
  them, the root steps and the call phases keep working and the entity steps are no longer reported.
