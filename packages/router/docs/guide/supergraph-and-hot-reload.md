# The supergraph from a file or a url, and hot reload

`supergraph` takes the SDL as a string, a file or a url. A file or a url is read again when it changes,
and the router replaces the supergraph it serves without dropping a request.

- [A file](#a-file)
- [A url](#a-url)
- [What happens at a swap](#what-happens-at-a-swap)
- [A supergraph that does not build](#a-supergraph-that-does-not-build)
- [WebSockets](#websockets)
- [`router.reload()` and `router.supergraph`](#routerreload-and-routersupergraph)
- [Options](#options)

## A file

```ts
import { createRouter } from '@softistx/graxia-router';

const router = createRouter({
	supergraph: { file: 'supergraph.graphql' },
});
await router.ready; // the first read and build: rejects when the file cannot be served
Bun.serve({ port: 4000, fetch: router.fetch });
```

The router watches the file's directory (so a deploy that writes beside the file and renames it over
is seen), waits 100 ms after the last event, and compares the SHA-256 of the content with the supergraph
it serves: a save with the same content does nothing. `{ file, watch: false }` turns the watcher off
(use `router.reload()`); `{ file, watch: { debounceMs: 250 } }` changes the delay.

A deploy should write the new file in one step. An empty file is refused (the router keeps serving what it has).

## A url

```ts
const router = createRouter({
	supergraph: {
		url: 'https://registry.example.com/supergraph.graphql',
		pollMs: 30_000,
		headers: { authorization: `Bearer ${process.env.REGISTRY_TOKEN}` },
	},
});
```

The router polls every `pollMs` (10 seconds by default; `0` turns polling off) and sends `If-None-Match`
with the last `ETag` it served, so a registry that answers `304` costs nothing. The `ETag` is remembered
only once the new supergraph is serving: a build that failed is tried again at the next poll. A read
takes 30 seconds at most, polls never overlap, and the timer does not keep the process alive. The url is
never quoted with its credentials in a message.

The url is read over https. A plain `http:` url is refused at `createRouter` unless its host is `localhost`,
`127.0.0.1` or `::1`, or `allowInsecure: true` is set (for a network you trust, such as a private mesh):

```ts
createRouter({
	supergraph: {
		url: 'http://registry.internal/supergraph.graphql',
		allowInsecure: true,
	},
});
```

The router follows redirects itself, up to 5: a hop to plain http outside localhost is refused the same way before it is requested (so https to http to https is refused too), and the `headers` option is sent only to the origin you gave, never to another one a redirect leads to. The body is read as a stream
and capped at `maxBytes` (10 MiB by default): a `Content-Length` over it fails before the body is read, and a
body that grows past it is cancelled. Either way the read fails like any other, so the router keeps serving
the supergraph it has and reports the failure once to `onUnexpected`. The supergraph is a
[trust root](./router-security.md#the-supergraph-is-a-trust-root).

## What happens at a swap

1. The new SDL is built as a whole new generation (its schema, its plugins' `onSupergraph` with the one it
   replaces as `previous`) and awaited until it is ready.
2. The router then points at it in one step: a request starts on the old generation or on the new one,
   never on a mix, and none fails.
3. The old generation keeps what it already took. It is disposed of when its requests, streams
   (SSE, multipart) and sockets are done, or after `reload.drainMs` (30 seconds by default) at the latest,
   whichever comes first. A request in flight finishes on the schema it started on.

A plugin's `setup` and `onDispose` run once in the life of the router; only `onSupergraph` runs for each
generation. A request that is still running at `drainMs` is aborted after a 1 second grace, and core waits for it a second time once it has aborted, so a request lives `drainMs` plus two seconds at the most. A socket whose upgrade succeeded but which never opens holds its old generation until `drainMs` too; that is the bound. `router.dispose()` does not wait for the drain: it stops every generation at once.

## A supergraph that does not build

The old generation keeps serving. The failure goes to `onUnexpected` (once for the same message, until it
changes or a reload succeeds): an unreadable or empty file, a registry that answers an error, a body over `maxBytes`, an SDL that
is not a supergraph, an `onSupergraph` hook that throws. A hook that throws refuses the new supergraph
before it serves anything. The hook runs while the next generation is built, before the swap, so it can see a
supergraph that never serves when `dispose()` abandons the reload.

```ts
const router = createRouter({
	supergraph: { file: 'supergraph.graphql' },
	onUnexpected(error, info) {
		console.error('supergraph not reloaded', info.phase, error);
	},
});
```

A failed reload reaches `onUnexpected` with phase `"setup"`: core's phases have no `reload`, so tell it from
a failed start by the router's message (`the router could not reload its supergraph`, in the default log) or by
the error itself.

## WebSockets

`router.websocket` is one handler for the life of the router. Each socket goes on serving the generation
that upgraded it (it keeps its schema), and a new socket gets the current one. When the old generation
drains, its sockets close with code `1001`; a client reconnects and lands on the new one. Static options of
the WebSocket (payload size, idle timeout) come from the first generation. `router.serve()` follows the swaps;
with your own `Bun.serve`, pass `router.fetch`, `router.upgrade` and `router.websocket`.

## `router.reload()` and `router.supergraph`

```ts
const { id, changed } = await router.reload();
router.supergraph.id; // SHA-256 of the SDL served now
```

`reload()` reads the source now and swaps when the content differs (`changed: false` otherwise). It works
with `{ file }` and `{ url }` only; with an SDL string or composed subgraphs it rejects with a
`GraxiaConfigError`. A failure rejects the call and is not reported to `onUnexpected`.
`router.supergraph` is the `SupergraphInfo` served now (`id`, `sdl`, `schema`, `subgraphs`) and throws
before `router.ready`.

## Options

| Option                                   | Default | Minimum | Meaning                                                     |
| ---------------------------------------- | ------- | ------- | ----------------------------------------------------------- |
| `supergraph: { file, watch? }`           | watched | 0       | `watch: false`, or `{ debounceMs }` (whole ms, default 100) |
| `supergraph: { url, pollMs?, headers? }` | 10 000  | 0       | `pollMs: 0` stops polling                                   |
| `supergraph: { url, allowInsecure? }`    | `false` |         | plain http outside localhost is refused unless `true`       |
| `supergraph: { url, maxBytes? }`         | 10 MiB  | 1       | whole bytes; a longer body is refused                       |
| `reload: { drainMs }`                    | 30 000  | 0       | longest wait before an old generation is disposed of        |

A value that is not a whole number of milliseconds from its minimum to 2147483647 is a
`GraxiaConfigError` at `createRouter` (`supergraph.pollMs must be a whole number of milliseconds from 0 to 2147483647; got 1.5.`), and so are headers that are not valid. See [Troubleshooting](../troubleshooting.md#supergraph-from-a-file-or-a-url).
