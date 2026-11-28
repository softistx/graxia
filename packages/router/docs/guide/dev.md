# graxia-router dev

`graxia-router dev` is the command for working on a federation: it starts the subgraphs you list, composes
them, serves the router, and composes again each time an SDL file changes. A composition error prints in
the terminal with its file, line and fix, and goes out on a server-sent event stream; the last good
supergraph keeps serving until you fix it. It is for your machine, never for production: use
[`start`](./cli.md) there.

- [Quick start](#quick-start)
- [What it runs](#what-it-runs)
- [Watching and recomposing](#watching-and-recomposing)
- [Composition errors](#composition-errors)
- [The event stream](#the-event-stream)
- [GraphiQL in dev](#graphiql-in-dev)
- [The `dev` block](#the-dev-block)
- [Stopping](#stopping)

## Quick start

```ts
// graxia-router.config.ts
import { defineRouterConfig } from '@softistx/graxia-router';

export default defineRouterConfig({
	subgraphs: {
		users: { url: 'http://localhost:4001/graphql' },
		products: { url: 'http://localhost:4002/graphql' },
	},
	server: { port: 4000 },
	dev: {
		// The SDL of each subgraph: composed from the file, watched, named in errors.
		sdl: {
			users: './users/schema.graphql',
			products: './products/schema.graphql',
		},
		// Subgraphs that run as processes.
		commands: {
			users: { cmd: ['bun', 'run', '--watch', 'users/server.ts'] },
			products: { cmd: ['bun', 'run', '--watch', 'products/server.ts'] },
		},
	},
});
```

```sh
bunx graxia-router dev
```

```text
[users] listening on 4001
[products] listening on 4002
graxia-router dev: watching 2 path(s).
graxia-router dev listening on http://localhost:4000/
```

## What it runs

1. **The subgraph commands** of `dev.commands`, each with `Bun.spawn` and no shell, in `cwd` (the working
   directory by default). The environment is yours, plus `PORT` set to the port of the subgraph's `url` (and
   `env` of the command, which wins). Its output is printed line by line, prefixed with `[name]`.
2. **A wait for each url to answer.** `dev` polls the subgraph's `url` until it answers anything over HTTP, for up
   to `readyTimeoutMs` (30 seconds by default). A command that exits first, or never answers, stops `dev`
   with exit code `1` and a fix.
3. **The first composition.** With `dev.sdl` a subgraph is composed from its file; any other subgraph is asked
   for `{ _service { sdl } }`, or uses the `sdl` the config gives. If it fails, `dev` exits `1`: there is no
   supergraph to serve yet.
4. **The router,** on `127.0.0.1` (unless `server.hostname` says otherwise), on `server.port`, `PORT` or `4000`, with the event stream. There are no `/healthz` and `/readyz`
   probes: nothing probes a dev server.

A subgraph that exits later is reported (`[name] exited with code N`); the router keeps running.

## Watching and recomposing

`dev` watches the files of `dev.sdl` and the paths of `dev.watch` (files, or directories watched
recursively: the modules' schema files). After `debounceMs` (150 ms) without a change it composes again and
swaps the new supergraph in through the same [hot reload](./supergraph-and-hot-reload.md) as a `reload()`:
requests in flight finish on the old one. An editor that saves by renaming a file over the old one is
handled.

A subgraph that runs as a process with no `dev.sdl` entry is composed from its `_service { sdl }` at each
recomposition: add its schema directory to `dev.watch` so that a change triggers one.

## Composition errors

```text
dev/users.graphql:42:1 [SDL_SYNTAX] Syntax Error: Expected Name, found <EOF>.
  Fix: close the type definition.

graxia-router dev: the last good supergraph keeps serving. Fix the error and save.
```

Each error has the code, the subgraph, the file, the line and the column when the composer knows them, the
message and a fix. Two codes come from `dev` itself: `SUBGRAPH_SDL` is an SDL file that could not be read, and
`SUPERGRAPH_REFUSED` is a supergraph that composed but that the router refused to serve (the previous one keeps
serving, and its file is put back). The router keeps serving the last supergraph that composed. When the next save composes,
`dev` prints `graxia-router dev: recovered, the supergraph composes again.` and sends `recovered`.

## The event stream

`GET /__graxia/dev/events` (the path is `dev.events`) is a [server-sent event](https://developer.mozilla.org/docs/Web/API/Server-sent_events)
stream, served only by `dev`: under `start` the path is an ordinary `404`.

| Event       | Data                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| `status`    | Sent first. `{ state: "ok", id }`, or `{ state: "error", errors, text }` when the last composition failed.  |
| `reloaded`  | `{ type, id }`: a new supergraph serves; `id` is its SHA-256.                                               |
| `error`     | `{ type, errors, text }`: `errors` is a list of `{ code, message, fix, subgraph?, file?, line?, column? }`. |
| `recovered` | `{ type, id }`: the supergraph composes again after an `error`.                                             |

A `: keep-alive` comment goes out every 8 seconds, and the stream has no idle timeout, so it stays open for as long
as `dev` runs. A non-`GET` request gets `405`.

The stream is for the local machine only: it has no authentication and carries file paths (each `file` is relative
to the directory `dev` runs in). `dev` listens on `127.0.0.1` unless `server.hostname` says otherwise, and prints a
warning when the stream is open on another address (see [troubleshooting](../troubleshooting.md)). Set
`dev.events` to `false` to serve no stream.

```ts
type DevError = { message: string; file?: string; line?: number };

const events = new EventSource('http://localhost:4000/__graxia/dev/events');
events.addEventListener('error', (event) => {
	// `error` is also the name of EventSource's own connection error, which has no data.
	if (!(event instanceof MessageEvent)) return;
	const { errors } = JSON.parse(event.data) as { errors: DevError[] };
	console.error(errors.map((one) => `${one.file}:${one.line} ${one.message}`));
});
```

## GraphiQL in dev

`dev` turns the router's [`explain`](./plan-cache.md#explain-over-http) option on (set `explain: false` in the
config to keep it off), so a request that sends `x-graxia-explain: 1` comes back with `extensions.queryPlan`. It
also tells the GraphiQL plugin (`node_modules/@softistx/graxia-graphiql/docs/guide/graphiql.md`) it serves where it is: when your
`plugins` include `graphiql()`, the page then gets an **Explain** tab (the subgraph per field, the fetch
order and the durations of the last run) and a **composition error overlay** fed by the event stream above, with
no option of its own. Outside `dev` both stay off unless you set `explain` and `devEvents` on the plugin.

```ts
export default defineRouterConfig({
	subgraphs: { users: { url: 'http://localhost:4001/graphql' } },
	plugins: [graphiql()], // Explain tab and overlay: on under `dev`, off under `start`
});
```

The overlay lists each error's code, message, file and line and its fix, can be dismissed (`Escape` or the close
button), and clears itself on `recovered` or `reloaded`. The page's Content-Security-Policy is the same with or
without them: the stream is on the page's own origin.

## The `dev` block

| Key          | Type                                                   | Default                | Notes                                                                                                              |
| ------------ | ------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `sdl`        | `Record<string, string>`                               | none                   | The SDL file of a subgraph by name: composed from it, watched, named in errors. Relative to the working directory. |
| `watch`      | `false \| string[]`                                    | the `sdl` files only   | More files or directories that recompose; `false` turns every watcher off (`dev` then never recomposes by itself). |
| `debounceMs` | `number`                                               | `150`                  | Quiet time after the last change.                                                                                  |
| `events`     | `false \| string`                                      | `/__graxia/dev/events` | The stream's path (not the router's `path` nor a health path); `false` serves no stream.                           |
| `commands`   | `Record<string, { cmd, cwd?, env?, readyTimeoutMs? }>` | none                   | The subgraphs to start. Each name needs a `subgraphs` entry with a `url`. `readyTimeoutMs` defaults to `30000`.    |

`dev` needs `subgraphs`. `start`, `check` and `compose` ignore the block. A bad value is refused at start with its key path and a
fix, exit code `2` (see [troubleshooting](../troubleshooting.md)).

## Stopping

`SIGINT` (Ctrl-C) and `SIGTERM` stop, in order: the watchers, the event stream, the listener, the router,
and each subgraph process (`SIGTERM`, then `SIGKILL` after 5 seconds). A second signal kills every subgraph process with `SIGKILL` and exits `1` at once. A
signal during startup cancels it the same way.
A stop also cancels the SDL reads of a recomposition still running, so it never waits for a subgraph that does
not answer to time out.
