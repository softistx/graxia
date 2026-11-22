# @softistx/graxia-router documentation

| Page                                                              | Read it when                                                                                                                                              |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [The router](./guide/router.md)                                   | you set a router up: the supergraph, the options, how subgraphs are called, urls and timeouts, testing, compatibility with the federation gateway audit   |
| [In-process subgraphs](./guide/in-process-subgraphs.md)           | you run subgraphs in the router's process (tests, one-process deployments), let the router compose the supergraph at start, or sign its calls with `keys` |
| [Supergraph and hot reload](./guide/supergraph-and-hot-reload.md) | you read the supergraph from a file or a url, reload it without dropping requests, or drain WebSockets at a swap                                          |
| [Router security](./guide/router-security.md)                     | you decide which headers cross the router (`propagate`), sign its calls so subgraphs refuse direct traffic (`keys`, `signing`), or rotate the key         |
| [Federated subscriptions](./guide/federated-subscriptions.md)     | a client subscribes through the router: server-sent events or `graphql-transport-ws` to each subgraph, the token, per-event fields, closing, hot reload   |
| [Router plugins](./guide/router-plugins.md)                       | you write a plugin that sees the supergraph, the plan of an operation or each call to a subgraph: the phases, their order, the per-request state, retries |
| [Plan record, plan cache and spans](./guide/plan-cache.md)        | you inspect the plan of an operation, `router.explain` it, cache plans (in memory or in Redis), warm them after a swap, or trace the router's calls       |
| [The router config](./guide/config.md)                            | you write `graxia-router.config.ts`: `defineRouterConfig`, where the file is found, every key, how errors name the path                                   |
| [The graxia-router CLI](./guide/cli.md)                           | you start, compose or check a router from a terminal or CI: `start`, `compose --check`, `check`, exit codes, `/healthz` and `/readyz`                     |
| [graxia-router dev](./guide/dev.md)                               | you work on a federation: run the subgraphs, recompose when an SDL changes, composition errors with file, line and fix on an event stream                 |
| [Errors and masking](./guide/errors.md)                           | you want to know what a client reads when a subgraph fails, what production masks, and where to log it                                                    |
| [Troubleshooting](./troubleshooting.md)                           | you have an error message or an `extensions.code` in front of you and want its cause and its fix                                                          |
| [Roadmap](./roadmap.md)                                           | you want to know what the router does today and what comes next                                                                                           |

The effort-wide roadmap is [`docs/roadmap.md`](../../../docs/roadmap.md). Subgraphs and composition are documented with [`@softistx/graxia-federation`](../../federation/docs/README.md).
