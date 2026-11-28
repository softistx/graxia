# The router config

A router run by the [`graxia-router` CLI](./cli.md) reads its options from a config file. The file's
default export is an object with the options of [`createRouter`](./router.md#options), plus `server` and
`health`. `defineRouterConfig` types it, and the same shape is checked when the CLI loads the file.

- [A config file](#a-config-file)
- [Where the file is](#where-the-file-is)
- [Keys](#keys)
- [How a config is checked](#how-a-config-is-checked)
- [In code](#in-code)

## A config file

```ts
// graxia-router.config.ts
import { defineRouterConfig } from '@softistx/graxia-router';

const secret = process.env['SUBGRAPH_SECRET'];
if (!secret) throw new Error('Set SUBGRAPH_SECRET: 32 bytes or more.');

export default defineRouterConfig({
	subgraphs: {
		users: { url: 'https://users.internal/graphql' },
		products: { url: 'https://products.internal/graphql', timeoutMs: 5_000 },
	},
	keys: { kid: '2026-11', secret },
	planCache: { max: 1_000, warmup: { top: 20 } },
	subscriptions: { sse: true },
	server: { port: 4000 },
});
```

`defineRouterConfig` returns its argument: it is there for the editor. A wrong key or a wrong type fails
in the editor, and `schema` and `internalPlugins` are not accepted, since a file cannot hold them.

## Where the file is

`graxia-router` looks in the working directory for `graxia-router.config.ts`, then `.js`, then `.mjs`.
`--config <path>` names a file instead; a relative path is read from the working directory. The file is
imported with Bun, so a `.ts` config needs no build. Its default export is the config.

## Keys

Everything `createRouter` takes as data is accepted; the options below are the router's own, and the
core options (`limits`, `caches`, `batching`, `uploads`, `csrf`, `introspection`, `shutdownTimeout`,
`plugins`, …) keep the meaning they have in `createGraxia` (`node_modules/@softistx/graxia/docs/README.md`).

| Key                                                                      | Notes                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supergraph`                                                             | The SDL, `{ file, watch? }` or `{ url, pollMs?, headers?, allowInsecure?, maxBytes? }` (https outside localhost unless `allowInsecure`; body capped at `maxBytes`, 10 MiB). Needed unless `subgraphs` is what the router composes.           |
| `subgraphs`                                                              | By name: `{ url, sdl?, timeoutMs?, maxResponseBytes?, subscriptions? }` or `{ app, … }`. `compose` and `check` need it.                                                                                                                      |
| `reload`                                                                 | `{ drainMs?, … }`: see [supergraph and hot reload](./supergraph-and-hot-reload.md).                                                                                                                                                          |
| `keys`, `signing`                                                        | A key `{ kid, secret }` (the secret is 32 bytes or more) or `{ current, previous? }`; `signing` is `{ ttlSeconds?, version?, skipHeaders?, bindSocketOperation? }` and needs `keys`.                                                         |
| `propagate`                                                              | The headers that cross the router: see [router security](./router-security.md).                                                                                                                                                              |
| `planCache`                                                              | `false` or `{ store?, keyPrefix?, max?, ttlMs?, warmup? }`: see [plan cache](./plan-cache.md).                                                                                                                                               |
| `subscriptions`                                                          | `{ sse?, ws? }` of the endpoint, as core takes them.                                                                                                                                                                                         |
| `explain`                                                                | `true` or `false`: `extensions.queryPlan` for a request with `x-graxia-explain: 1`, on an unmasked router (`maskErrors: false`). **On in `dev`** unless the config says `false`. See [explain over HTTP](./plan-cache.md#explain-over-http). |
| `subgraphTimeoutMs`, `subgraphMaxResponseBytes`, `forwardSubgraphErrors` | As in the [options table](./router.md#options).                                                                                                                                                                                              |
| `health`                                                                 | `true`, `false` or `{ livePath?, readyPath?, drainDelayMs? }`. **On in the CLI** unless the config says `false`; off in `createRouter`.                                                                                                      |
| `dev`                                                                    | `{ sdl?, watch?, debounceMs?, events?, commands? }` of `graxia-router dev`; ignored by the other commands. See [dev](./dev.md#the-dev-block).                                                                                                |
| `server`                                                                 | `{ port?, hostname? }` of `start` and `dev` (`dev` listens on `127.0.0.1` when `hostname` is unset). `port` is the config's, else `PORT`, else `4000`; `0` picks a free port.                                                                |

## How a config is checked

The file is validated with a schema before the router is created. Every refused key is listed on a line
of its own, `router config: <path> <what is wrong>`, with the path as the file writes it, and what to
write instead:

```
router config: subgraphs.products.url must be an absolute http(s) URL with no credentials, such as https://products.internal/graphql; got "products.internal".
router config: subgraphTimeout has no key "subgraphTimeout". Did you mean "subgraphTimeoutMs"?
```

A config error exits 2 (see [exit codes](./cli.md#exit-codes)). Each message is in the
[troubleshooting page](../troubleshooting.md#the-router-config-and-the-cli).

## In code

`loadRouterConfig` and `parseRouterConfig` live on the `@softistx/graxia-router/config` subpath, so the main entry loads no `zod`. `loadRouterConfig(path?)` finds, imports and validates the file as the CLI does. `parseRouterConfig(value)`
validates an object you built. Both throw a `GraxiaConfigError` that holds every line.

```ts
import { createRouter } from '@softistx/graxia-router';
import { loadRouterConfig } from '@softistx/graxia-router/config';

const { server, ...options } = await loadRouterConfig();
const router = createRouter(options);
router.serve({ port: server?.port ?? 4000 });
```
