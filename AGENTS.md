# AGENTS.md

Instructions for any coding agent working in `graxia`.

The owner's global rules (worktrees, Conventional Commits, `bun check`, CI,
merges) are in `~/.claude/CLAUDE.md`; this file states only what is this
repository's own.

## What this repository is

graxia is a Bun-only GraphQL server engine on graphql 17: typed plugins,
GraphQL over HTTP, SSE, graphql-transport-ws on Bun's WebSocket, `@defer`/`@stream`,
trusted documents, telemetry on `@softistx/telemetry`, an MCP server. It is open source (MIT) and
published to npm under `@softistx/graxia*`. The plan is `docs/plan.md`, the consumer
roadmap `docs/roadmap.md`, the slices are the GitHub issues `S0`..`S51` (M7 is `S30`..`S51`)
(tracking issue "graxia v0 roadmap").

| package                       | what it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@softistx/graxia`            | the engine (`createGraxia`, plugins, transports, limits, trusted documents, telemetry). Peer `graphql ^17`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@softistx/graxia-redis`      | `redisPubSub()`, `redisCache()`, `redisFieldLimit()` on `@softistx/redis`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `@softistx/graxia-graphiql`   | GraphiQL 6 bundled, Apollo Sandbox option                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `@softistx/graxia-mcp`        | MCP over Streamable HTTP, OAuth resource server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@softistx/graxia-envelop`    | `fromEnvelop(plugins)` adapter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@softistx/graxia-federation` | Federation v2 subgraph side: `createSubgraphSchema`, the directives per `@link` version, `_service`, `_entities` with `__resolveReference(s)`, `subgraphAuth` and the router token (`./token`), `composeSupergraph` (`./compose`, on the optional MIT peer `@theguild/federation-composition`) and `checkSupergraph` (M7, released, 0.5.2 at this writing)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@softistx/graxia-router`     | Federation v2 router: `createRouter` over a supergraph (queries and mutations over HTTP subgraphs on `@graphql-tools/federation`), a graxia instance with core's edge options and plugin-context check, `SUBGRAPH_*` errors and `forwardSubgraphErrors` (subgraph errors masked unless `maskErrors: false`), in-process subgraphs and composition at start (`subgraphs` as apps, urls or a mix, `keys`), router plugins (`defineRouterPlugin`: `onSupergraph`, `onPlan`, `onSubgraphRequest`, `onSubgraphResponse`, `onSubgraphError`), headers by allow-list (`propagate`) and signed calls with a nonce and a ttl (`keys`, `signing`), both as built-ins around the host plugins, the supergraph from a file or a url with hot reload (`supergraph: { file }` or `{ url }`, `router.reload()`, drained generations; a typed config `defineRouterConfig` checked by a zod schema, `loadRouterConfig`, the `graxia-router` bin with `start`, `dev`, `compose [--out] [--check]` and `check`, and the `health` option for `/healthz` and `/readyz`; `defineRouterConfig` (main entry); subpaths `./config` (`defineRouterConfig`, `loadRouterConfig`, `parseRouterConfig`) and `./mcp`: `routerMcp` over the supergraph, optional peer `@softistx/graxia-mcp`; M7, released, 0.8.0 at this writing) |

`@graxia/core` is public since S8 (first publish 0.1.0) and `@graxia/redis` since S13 (first
publish 0.1.0, released with core 0.2.0), `@graxia/graphiql` is published from 0.4 (M4, first publish 0.1.0), `@graxia/mcp` is public since S23 (first publish 0.1.0, in 0.5), and `@graxia/envelop` is public since S27 (first publish 0.1.0, in 0.6); `@softistx/graxia-federation` and `@softistx/graxia-router` lost `"private": true` in S51 and are released (federation 0.5.2, router 0.8.0 at this writing); a package that is still private stays so until its own slice, and removing it is
a deliberate change, named in its PR. Up to 0.14 the packages were published as `@graxia/*`; they moved to `@softistx/graxia*` (core without the `-core` suffix) in the next minor, and the history above keeps the names of its day.

## Scripts

- `bun run changeset:status` compares against `origin/develop`; set `CHANGESET_BASE`
  to compare against another base, e.g. `CHANGESET_BASE=origin/feat/m1-http-core bun run changeset:status`
  from a slice branch of an integration branch.

- `bun run conformance:subgraph` runs Apollo's official subgraph compatibility suite
  (`fedtest pm2 --failOnRequired`, pinned by `UPSTREAM_SUITE` in `packages/federation/src/compat/upstream.ts`)
  against the `products` fixture subgraph of `packages/federation/src/compat`. It is not in the PR bar and has
  no workflow: it runs in the daily full pass, after `bun run build`. It needs Node 24 or later, npm 11.6 or
  later and `APOLLO_ELV2_LICENSE=accept` (Rover downloads Apollo Router and composition, Elastic License 2.0;
  the script never sets it), fetches the suite with `npx` (no dependency here, no Docker) and uses ports 4000,
  4002, 4003 and 8088 beside the fixture's 4001 (`PORT`); `--serve` only serves the fixture. The pin fixes the
  suite, and by default the composition (2.15.1) and the router (2.16.1) it runs; what floats is its npm
  dependencies (Rover, PM2, Jest), which resolve at run time.
  PM2 runs with a short `PM2_HOME` (`p`) in the run's temporary directory (macOS caps a socket path at 104 characters), never the user's; the run stops after ten minutes
  and cleans up on SIGINT and SIGTERM. The bar runs the port instead:
  `packages/federation/src/compat/*.test.ts` (the fixture and its MIT notice, `compat/NOTICE`, are copied from
  the suite). On a new version of the suite, copy its `products.graphql`, port what changed in its
  `src/tests`, and move `UPSTREAM_SUITE` and the README's compatibility table.

## Generated files

Three files are generated and never edited by hand; a spec fails when one is stale.

| script                         | owns                                                       | command                                                            |
| ------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `scripts/plugin-index.ts`      | `plugins/graxia/skills/use-graxia/references/packages.md`  | `bun run plugin:index` (`--check`)                                 |
| `scripts/llms.ts`              | `llms.txt` and `llms-full.txt` at the repository root      | `bun run llms` (`--check`)                                         |
| `codegen-fixture/generated.ts` | `packages/core/src/schema/` and `packages/federation/src/` | `bun run codegen:fixture` in the package (`codegen:fixture:check`) |

Run them after a change to a published package's `package.json` (version, description, peers,
`exports`), its public exports, its README, `docs/guide/*.md` or `docs/troubleshooting*.md`.
`bun run changeset:version` regenerates them too: commit the result on the Version PR branch, or the
stale specs fail. `llms.ts` writes two files, `llms.txt` and `llms-full.txt`. `bun test ./scripts/` (in CI)
runs `plugin-index.spec.ts`, `llms.spec.ts`, `codegen-fixtures.spec.ts`, `plugin-manifests.spec.ts` and `private-links.spec.ts`. The index reads the
public names from the source of each `exports` entry; the roadmap pages are not in `llms*.txt`.

The repository and the packages were private and are public since 2026-12-01; the rule stays: a shipped file (README, `docs/`, the plugin, `llms*.txt`, a changeset) never links to
`github.com/softistx/graxia`: a link inside one package stays relative, one across packages is the path
`node_modules/@softistx/<pkg>/docs/...`, an issue or a pull request is plain text ("graxia#225"), and `examples/` or `src/` is inlined or described.
`scripts/private-links.ts` (`bun run links`, and its spec) refuses it; `CHANGELOG.md` (its history) and `package.json` are exempt. New changelog entries are plain (`.changeset/config.json` uses the built-in `@changesets/cli/changelog`, not `@changesets/changelog-github`) because the generated entries ship in every tarball and a github.com link would 404 once the repository is private.

The release itself is its own step, after the Version PR merges: `bunx changeset git-tag && git push --follow-tags` from an up-to-date `develop`.
`publish.yml` then runs `scripts/deprecate-moved.ts` after the publish step (`continue-on-error`): once a `@softistx/graxia*` name is on npm, its old `@graxia/*` name is deprecated with "moved to <new>" (`npm deprecate`, idempotent, never an unpublish; `--dry-run` only prints). It skips a pair until the new name is published.

At a package's first publish, drop its "not published yet" wording from README.md and SKILL.md, and SKILL.md's envelop pointer becomes
`node_modules/@softistx/graxia-envelop/docs/guide/envelop.md`, then regenerate.

## Invariants

- Bun only: `Bun.serve`, native WebSocket, Bun's Redis client (through `@softistx/redis`). No Node or Deno adapter.
- graphql 17 only. Incremental delivery (`@defer`/`@stream`) tracks each 17.x release.
- Imports carry no extension; consumers use `"moduleResolution": "bundler"`.
- Siblings depend on each other by `workspace:^`, never `workspace:*`.
- No private application names anywhere in code, docs or issues (`@alxia/graphql` is public).
- Every package has a README, `docs/`, and a changeset per change.

## Deliberate duplication

- `packages/graphiql/src/client/transport.ts` `toResponse`/`byteLength` copy the toolkit's `toSubscriptionResponse`/`byteLength`
  (`@graphiql/toolkit` `create-transport`): they are private there, and the SSE subscription needs the same
  `TransportResponse` shape (`ok`, timing, sizes) the response pane reads. Change the toolkit's shape, change the copy
  (`transport.test.ts`).
- `packages/redis/src/channel.ts` copies core's `channelOf` and `splitPublishArgs` instead of importing them:
  core keeps them internal (not in its public surface), and the `topic:id` channel is a wire format that two
  processes on different versions must agree on, so Redis owns it. `channel.test.ts` pins both copies to the
  same output; change one, change the other.
- `packages/router/src/supergraph/drain.ts` copies the settle-or-time-out race of core's `lifecycle.drain` (`packages/core/src/server/lifecycle.ts`, a closure there, not exported), and the router needs the same "settle or time out" for its own drain. Change one, check the other.
- `packages/router/src/telemetry.ts` loads the optional `@softistx/telemetry` peer the way core's `src/telemetry/api.ts` does, and `packages/router/src/plan/dry.ts` exports a `bareState` stand-in for the request state: core keeps its loader and its state factory internal. Change core's loader, check the copy. The same file's `MAX_TOKENS` (`plan/dry.ts`) copies core's parse limit. Install one copy of `@softistx/telemetry` per router: with two, the router's spans and its calls do not share a parent.
- `packages/router/src/defer-scope.ts` copies the tri-state `if` and the `@skip`/`@include` rules of core's `would-be-incremental.ts` (`packages/core/src/server/`): core keeps them internal. Change one, check the other. The router treats an uncertain `if` as active (it never streams a root field); core treats it as inactive.
- `packages/mcp/src/tools/operation.ts` copies core's parse fix texts (`PARSE_FIX`, the token-limit fix, and `Flatten the operation.` of the
  nesting overflow, from `packages/core/src/document/parse.ts`):
  core does not export them. Change core's wording, change the copy.
- `packages/mcp/src/operations/documents.ts` reads the three `TrustedManifest` formats itself instead of using
  core's `normalizeManifest`: core keeps it internal, and the reader must also report a bad entry by its id
  rather than throw on the first. A fourth manifest format in core is added there too
  (`operations-tools.test.ts` runs the three).

- `packages/router/src/create-router.ts` copies two things core keeps internal. `CSRF_HEADER` is
  `Symbol.for('graxia.csrfHeader')`, core's `csrfHeaderKey` (`packages/core/src/security/header-key.ts`): the
  router mirrors it so `createTestClient(router)` reads it. `shuttingDown` repeats the `503` `SHUTTING_DOWN`
  body of core's `shuttingDown` (`packages/core/src/server/request.ts`), for a router disposed while it was
  still composing, which has no instance to answer (so no `x-request-id`). Change core's key or wording, change the copies
  (`create-router.test.ts`, `start-lifecycle.test.ts`).
- `packages/federation/src/types.ts` `ReferenceContextCheck` repeats the property name of core's
  `ResolversContextMismatch` (`createSchema<Ctx>: these resolvers expect another context (see expected)`):
  core does not export it, and one troubleshooting entry covers both refusals. Change core's wording, change the copy.
- `packages/router/src/critical.ts` `isSingle` copies core's `isSingleResult`
  (`packages/core/src/server/stage.ts`): core keeps it internal. A new stream shape in core is added there too
  (`critical.test.ts`, "streams").
- `packages/router/src/plugins/lifecycle.ts` (the reverse-order dispose loop that runs every `onDispose` and
  rethrows the first error, and the `ready` set of the plugins whose `setup` completed) and
  `packages/router/src/plugins/engine.ts` `hooksOf` (a phase's hooks bound to their plugin, in `sortByEnforce`
  order) are near-copies of core's `packages/core/src/plugins/engine/dispose.ts`, `setup.ts` and
  `engine/index.ts`: core runs both per instance and keeps them internal, while a router runs `setup` and
  `onDispose` once across the instances it builds. Change core's dispose order or what it counts as set up,
  change the copies (`plugins/lifecycle.test.ts` pins them).
- `packages/router/src/config/schema*.ts` (the zod schema of the router config) restates the runtime validators of `createRouter` and its helpers (`resolve.ts`, `security/propagate.ts`, `supergraph/source.ts`, ...) instead of calling them: the config is read before any router exists, and every problem must be reported at once with its key path (`router config: <path> ...`), which a validator that throws on the first one cannot do. The keys are what can drift: `config/define.test-d.ts` pins the config's types to `RouterOptions`, and `config/schema-keys.test.ts` pins the schema's keys to it. Change a runtime check, change the schema's.
- `packages/router/src/serve-routes.ts` `DEFAULT_PATH` (`/graphql`) copies core's default `path` (applied as `options.path ?? '/graphql'` in `packages/core/src/server/resolve-options.ts`; `options.ts` documents it): `reservedPaths` needs it to refuse a `serve({ routes })` entry on the GraphQL path before any generation exists, and core keeps no exported constant. `serve-routes.test.ts` ("refuses a route on the path of the router", a router with the default `path`) pins it; change core's default, change the copy.
- `packages/graphiql/src/options.ts` repeats the `DEV_HINT` key (`'graxia.dev'`) and the hint's shape that `packages/router/src/dev/serve.ts` puts in the server context: graphiql cannot import the router (the router depends on nothing of graphiql, and graphiql must stay usable under core alone). `packages/graphiql/src/explain.test.ts` pins the graphiql side; change one, change the other.
- `packages/router/src/executor/ws/state.ts` `SOCKET_AGE_CODE` (4403) repeats the close code of
  `packages/federation/src/auth/socket-age.ts` `AGE_CLOSE_CODE`, which is graphql-transport-ws "Forbidden": core
  keeps its `CloseCode` internal (do not export it). Federation closes a socket with 4403 at its
  `maxConnectionAgeSeconds`; the router reads a 4403 before the acknowledgement as a refusal and one after it as
  the socket's age limit, and reopens the upstream (`ws/reconnect.ts`). Change the code in one, change the other.

## Divergences from nxgt-data

Skeleton copied from nxgt-data (`lay-out-a-library-monorepo`); declared differences:

- **No `bunfig.toml`**: no private registry; everything resolves from npmjs.
- **Public npm, `scripts/publish.ts`**: not nxgt-data's dual registry publisher, and not
  `changeset publish` either, which falls back to a plain `npm publish` that leaves
  `workspace:^` in the manifest. The script packs each public package with `bun pm pack`,
  asserts the packed manifest holds no `workspace:` range, runs `npm publish <tgz>`
  (provenance in CI), skips versions already on npm (and a publish that npm refuses because the version is already there: E409 "previously staged version" or E403 "You cannot publish over the previously published versions", when several tag runs of one commit follow each other). It refuses (dry run too) while unversioned changesets exist
  or a package is 0.0.0, and it never tags: after the Version PR merges, from an
  up-to-date `develop`, run `bunx changeset git-tag && git push --follow-tags`.
  `bun run publish:dry-run` packs and asserts only. `publishConfig` is
  `{ "access": "public" }` (the org is on npm Teams; `npm publish --access public`), and `scripts/artifacts/manifest.ts` `accessProblems` checks
  that; `verify:artifacts` also fails on a
  `workspace:` range in any packed manifest.
- **`publish.yml` instead of `release.yml`**: runs `scripts/publish.ts` on tags `v*` and `**@*` (also `release: published` and
  `workflow_dispatch`), org secret `NPM_TOKEN` (installs read `NPM_SOFTISTX_READ_TOKEN` through `bunfig.toml`). The "Version packages" PR is made
  locally (`bun run changeset:version`); nothing opens it in CI. The token's npm user
  must be a member of the `graxia` npm org.
- **`typecheck` is `bun check`** (package and root), with `typecheck:scripts` kept on
  `tsc` for `scripts/` (its own relaxed tsconfig). Biome's script is `lint`/`fix`,
  never `check`. `build.ts` still uses `tsc` to emit declarations. `tsc` is
  TypeScript 7; `scripts/plugin-index.ts` imports the compiler API from the
  `typescript-6` alias (`npm:typescript@~6.0.3`) until TS 7 ships a stable one
  (#119).
- **`ci.yml`**: one light job on `pull_request` to `develop` and `feat/**`; no
  service caches (Redis specs, when they land, skip without `REDIS_URL`).
  No `nightly.yml` or `nxgt-versions.yml` yet.
- **`examples/host-embedding`** is a private workspace member, never published: the root `test` runs it after the packages (`bun run --filter './examples/*' test`), and it needs `bun run build` first (it imports `@softistx/graxia`'s `dist`). `.changeset/config.json` keeps private packages out of versioning and tags.
- **`examples/federation`** is the second private workspace member: three subgraphs (users, products, reviews) and a router, with the same run rule as host-embedding (`bun run build` first). Its spec covers a query across all three, a federated subscription, signed calls and MCP through `routerMcp`; `bun run dev` there runs `graxia-router dev`. It reads the packages' `dist`, so a change to the router or the federation package that breaks it fails the root `test`.
- **`plugins/graxia`** carries a generated package index (see "Generated files").
