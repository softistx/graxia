# The graxia-router CLI

`graxia-router` starts a router from a [config file](./config.md), composes its supergraph and checks it
in CI.

- [Commands](#commands)
- [Exit codes](#exit-codes)
- [Health probes](#health-probes)
- [Stopping](#stopping)
- [Checking a supergraph in CI](#checking-a-supergraph-in-ci)

## Commands

```sh
bunx graxia-router start   [--config <path>]
bunx graxia-router dev     [--config <path>]
bunx graxia-router compose [--config <path>] [--out <file>] [--check <previous.graphql>]
bunx graxia-router check   [--config <path>]
bunx graxia-router --help
bunx graxia-router --version
```

- **`start`** serves the router with `/healthz` and `/readyz`. It listens at once, so "listening on" is
  printed before the supergraph is loaded and `/readyz` answers `503` until it is served. `server.port`, `PORT` or `4000` is the port.
- **`dev`** starts the config's subgraph commands, composes, serves the router and recomposes when an SDL file
  changes, with an event stream for composition errors. It listens on `127.0.0.1` unless `server.hostname` says
  otherwise (`start` follows the config only). For development only: see [dev](./dev.md).
- **`compose`** reads the config's `subgraphs`, composes them as the router does at start and prints the
  supergraph SDL, or writes it to `--out`. The config needs `subgraphs`: a `supergraph` is already composed.
  With `--check <previous.graphql>` the new supergraph is compared with the previous one, with
  `checkSupergraph` (`node_modules/@softistx/graxia-federation/docs/guide/composition.md`); every change is printed on stderr
  with its fix, and a breaking one exits 1.
- **`check`** validates the config and composes and builds the router, without serving it.

## Exit codes

| Code | Meaning                                                                                                                                                                                                                                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0`  | Ok: the command did what it was asked, `compose --check` found no breaking change, `start` or `dev` stopped after a signal.                                                                                                                                        |
| `1`  | A check or the composition failed: a subgraph's SDL could not be read, the subgraphs do not compose, a breaking change, a start that failed, a `dev` whose first composition failed or whose subgraph command exited or did not answer.                            |
| `2`  | A usage or config error: an unknown command or flag, a flag without a value, a config file that is missing, cannot be imported or is refused (by the schema or by `createRouter`), an invalid `PORT`, a `--check` file that cannot be read or is not a supergraph. |

## Health probes

| Path       | Answers                                                                                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/healthz` | `200 {"status":"ok"}` whenever the process answers.                                                                                                             |
| `/readyz`  | `200 {"status":"ready"}` once a supergraph is loaded; `503` with `"reason":"starting"` before the first one, and with `"reason":"disposing"` once a stop began. |

Both answer `GET` and `HEAD` (any other method gets `405` with `allow: GET, HEAD`), never cache, and are
answered before any plugin or limit. Use `/healthz`
for a liveness probe and `/readyz` for readiness. The paths are `health.livePath` and `health.readyPath`;
`health: false` turns them off. In code, `createRouter({ health: true })` adds them to `router.serve`, which
then may be called before `router.ready`.

## Stopping

`SIGINT` and `SIGTERM` call `router.dispose()`: `/readyz` turns `503` (`disposing`) and the listener stays
up for `health.drainDelayMs` (`1000` ms by default), so that a load balancer takes the router out of
rotation before the port closes. Then the listener stops, the requests in flight finish (up to
`shutdownTimeout`), the plugins are disposed of and the process exits `0`. A second signal prints
`second signal: exiting without draining` and exits `1` at once. A start whose supergraph never loads
disposes of the router and exits `1`.

## Checking a supergraph in CI

Keep the last published supergraph in the repository, and fail a change that breaks it:

```sh
bunx graxia-router compose --out supergraph.next.graphql --check supergraph.graphql
```

Exit `1` prints each breaking change with a `Fix:` line. Once the change is accepted, replace
`supergraph.graphql` with the new file.
