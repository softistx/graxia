# Troubleshooting: plugins and context

Plugin, request-state and context errors, headed by the message as it appears. The rest is in [Troubleshooting](./troubleshooting.md).

## Unexpected error.

A response carries `Unexpected error.` with `extensions.code: "INTERNAL_SERVER_ERROR"` and a
`correlationId`. A resolver threw something that is not an `exposedError` or a `GraphQLError`, or a
plugin hook, `context` or `execute` failed. The message is masked on purpose.

Find the cause: the `correlationId` equals the `x-request-id` response header, and `onUnexpected`
received the original error with the same id.

```ts
createGraxia({
	schema,
	onUnexpected: (error, { correlationId }) =>
		logger.error({ err: error, correlationId }),
});
```

In development the default logs it with `console.error`; in production nothing is logged until you
set `onUnexpected`. To show an error to the client, throw `exposedError`. See [Errors](./guide/errors.md).

## Property '"graxia: plugin \"auth\" needs context.request, which nothing provides (the factory\'s result, ContextInit<Host> on its init, createGraxia<Host>()(...), or an earlier plugin)"' is missing in type '[GraxiaPlugin<…>]'

A type error on the `plugins` option of `createGraxia`. In full:

```text
Type '[GraxiaPlugin<{ request: Request; }, {}, "auth">]' is not assignable to type
'readonly [GraxiaPlugin<…>] & { readonly "graxia: plugin \"auth\" needs context.request, which nothing
provides (the factory's result, ContextInit<Host> on its init, createGraxia<Host>()(...), or an earlier plugin)": never; }'.
```

The named plugin was built with `definePlugin<{ request: Request }>()`, and neither the `context`
factory, nor the host type declared on its `init`, nor a plugin before it provides `request`. The
message names the first plugin that fails (a plain `string` name is given by position, `plugin at index 1`, counted from 0)
and every field nothing provides. A field provided with another type is reported once the missing ones are provided. Fix it where the field comes from:

```ts
createGraxia({
	schema,
	// declare the host context on the factory's `init` and return the field ...
	context: ({ request }: ContextInit<{ request: Request }>) => ({ request }),
	// ... or list the plugin that adds it before this one
	plugins: [auth],
});

// ... or state the host explicitly with the curried form
createGraxia<{ request: Request }>()({ schema, plugins: [auth] });
```

A field provided with another type reads `… needs context.db, which the context provides as another
type`. An optional field (`{ db?: string }`) may be absent. Before this check (a minor of
`@softistx/graxia`), such a call compiled and either failed at runtime or worked only through an untyped
`serverContext`. The check does not run with an explicit `createGraxia<Host>({ ... })`; write `createGraxia<Host>()({ ... })` instead. See
[Plugins](./guide/plugins.md#typed-context).

## Duplicate plugin name "x" at indexes 0 and 2

Two plugins in `plugins` share a `name`. Names are unique; rename one, or remove the duplicate.
Only `plugins` is checked: the plugins a package built on graxia adds through
[`internalPlugins`](./guide/plugins.md#internal-plugins-of-a-package-built-on-graxia) take no name from yours.

## A validation failure cannot be tied to its WebSocket

A document that fails validation never reaches `onExecute`, so `args.contextValue` is out of reach.
Read `serverContext` in the `onValidate` payload (or its after-hook's closure): it is a copy of the
context the host gave `graxia.upgrade`, plus `server` and `connectionParams`. `onRequest` and `onParse` carry it too. See
[Reading the host context before onExecute](./guide/plugins.md#reading-the-host-context-before-onexecute).

## Every WebSocket operation fails a header check in `onParams`

An `onParams` hook that requires a client header also runs for each operation of a socket, whose browser upgrade request has
no custom header. Return early when the payload's `connectionParams` is set (only a socket operation has it), and
authenticate the socket with `connectionParams` (`onConnect`, or `init.connectionParams` in the `context` factory). Do not
test the `Upgrade` header: an HTTP client can forge it. See
[Header checks in onParams](./guide/websocket.md#header-checks-in-onparams).

## Request state key "x" is required but was not set

`state.require(key)` ran before any hook set the key. Set it in an earlier hook (an `onRequest` of a
plugin ordered first with `enforce: 'pre'`), or use `state.get(key)` when it is optional.

## Plugin "x" onContext must return an object or nothing, got null

An `onContext` hook returned `null`, an array or a primitive. Return an object to add to the context,
or return nothing.

```ts
onContext: () => ({ user: null }); // not `null`
```

## Plugin "x" failed during setup: …

The plugin's `setup` threw; the original error is the `cause` and its message follows. The first
failing `setup` stops the sequence (later plugins never ran theirs). Nothing is thrown at creation:
`graxia.ready` rejects, the failure is reported once through `onUnexpected` with `phase: "setup"`,
and every request answers the generic 500 until the process is fixed. Fail fast at startup by
awaiting it:

```ts
const graxia = createGraxia({ schema, plugins: [db] });
await graxia.ready; // rejects with the GraxiaPluginError
```

Fix the cause (a missing peer, a bad option, an unreachable service). On `dispose()`, `onDispose`
runs only for the plugins whose `setup` succeeded. See [Plugins](./guide/plugins.md#setup-and-dispose).

## Type '{ user: string; }' is not assignable to type 'MaybePromise<{ user: string; n: number; }>'

A type error on the `context` option of `createGraxia`. The schema was built with
`createSchema<Ctx>()`, and the context that the `context` factory, the plugins and graxia build does
not satisfy `Ctx`. The three forms:

- A key is missing: `Type '{ user: string; }' is not assignable to type 'MaybePromise<{ user: string; n: number; }>'`,
  then `Property 'n' is missing in type '{ user: string; }' but required in type '{ user: string; n: number; }'`.
- A key has another type: `Type 'number' is not assignable to type 'string'`, on the key of the returned object.
- With the curried form, a key of `Ctx` that neither `Host`, the factory nor a plugin provides is the same error: add it to `Host`.
- No `context` option at all: `Property 'context' is missing in type '{ schema: … }' but required in type
  '{ context: (init: ContextInit<…>) => MaybePromise<{ user: string; n: number; }>; }'`.

When the factory is a named function passed as a variable, the first line can show a long
intersection `(…) & (…)`; read the last line of the message, which names the missing or mistyped key.

The type in `MaybePromise<…>` is what the factory still has to return: the keys of `Ctx` that the
plugins, `serverContext` and graxia do not already provide.

Return the missing keys from the factory, add the plugin that provides them, or, with `createGraxia<Host>()(…)`, add the key to `Host`. Writing the
context once avoids the drift:

```ts
const context = async ({ request }: ContextInit) => ({
	user: await authenticate(request),
});
type Ctx = InferContext<typeof context, typeof plugins>;
const schema = createSchema<Ctx>()({ typeDefs, resolvers });
createGraxia({ schema, context, plugins });
```

The check is skipped for a plain `GraphQLSchema`, a plugin list that is not a tuple, and a call
with an explicit type argument on the direct call (do not write `createGraxia<…>({ … })`; type the host on the factory,
`ContextInit<{ db: Db }>`, or write `createGraxia<{ db: Db }>()({ … })`). See
[Context](./guide/context.md#write-the-context-once).

## onValidate: refuse(errors) needs at least one error

A `GraxiaConfigError` thrown by `refuse([])` in an `onValidate` hook; the operation answers with an
unexpected error. `refuse` ends validation with the errors it is given, so it needs one. Build the
error before the call, and to accept a document without validating it (a cache hit), call
`setResult([])` instead:

```ts
import { definePlugin, exposedError } from '@softistx/graxia';

export const membersOnly = definePlugin({
	name: 'members-only',
	onValidate: ({ request, refuse }) => {
		if (request.headers.has('authorization')) return;
		refuse([
			exposedError('UNAUTHENTICATED', 'Sign in to run this operation.', {
				extensions: { http: { status: 401 } },
			}),
		]);
	},
});
```

## A plugin's validation refusal is ignored: the operation runs anyway

A plugin that refuses a document with `setResult([error])` in `onValidate` can be overridden by a
later plugin that calls `setResult` too, such as a validation cache answering `[]`. Refuse with
`refuse([error])`: it ends the stage, so later `onValidate` hooks do not run. See
[Plugins](./guide/plugins.md#refusing-a-document).

## A refused document is refused again for an allowed caller

A validation cache that stores the `errors` of its `onValidate` after-hook and is listed before a plugin
that calls `refuse(errors)` (an authorization check) stores the refusal, then answers it to every
later caller with the same document, even an allowed one, until the entry is evicted. The after-hook
payload carries `refused: true` for a refusal: do not store the errors when it is set. See
[Plugins](./guide/plugins.md#refusing-a-document).

## Property 'fetch' does not exist on type '<Schema …>(options: CheckedOptions<…>) => Graxia<…>'

`createGraxia()` was called with no options: with no argument it returns the curried function (the
form `createGraxia<Host>()({ … })`), not a server. Pass the options in the second call:
`createGraxia<Host>()({ schema })`, or `createGraxia({ schema })`. The same holds for `serve`,
`execute` and the other members.

## getContext() called outside a graxia operation, or the instance was created with asyncContext: false

`getContext()` only works inside an operation (a resolver, or code one calls) and when `asyncContext`
is not `false`. Call it from a resolver, leave `asyncContext` on, or read the resolver's context
argument. See [Context](./guide/context.md).
