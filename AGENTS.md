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

Packages are under `packages/` (`core` is `@softistx/graxia`; `redis`, `graphiql`, `mcp`, `envelop`, `federation` and `router` are `@softistx/graxia-<name>`), examples under `examples/`, the Claude Code plugin under `plugins/graxia`.

## You touch X, read

| You touch | Read |
| --- | --- |
| what a package exports, or a package's first publish | `docs/agents/packages.md` |
| `changeset:status` or `packages/federation/src/compat` | `docs/agents/scripts.md` |
| a published `package.json`, README, `docs/guide`, a generated file, a link in a shipped file or a release | `docs/agents/generated-files-and-releases.md` |
| code that copies core or another package, or the code it copies | `docs/agents/duplication.md` |
| the build, `scripts/`, workflows, `publish.yml`, `examples/` or the plugin | `docs/agents/divergences.md` |

## Commands

- `bun run build` first, then `bun run typecheck`, `bun run test`, `bun run lint`, `bun run verify:artifacts`.
- After a change to a published package's manifest, exports or docs: `bun run plugin:index` and `bun run llms`.
- A shipped file (README, `docs/`, the plugin, `llms*.txt`, a changeset) carries no `github.com/softistx/graxia` link: `bun run links`.

## Invariants

- Bun only: `Bun.serve`, native WebSocket, Bun's Redis client (through `@softistx/redis`). No Node or Deno adapter.
- graphql 17 only. Incremental delivery (`@defer`/`@stream`) tracks each 17.x release.
- Imports carry no extension; consumers use `"moduleResolution": "bundler"`.
- Siblings depend on each other by `workspace:^`, never `workspace:*`.
- No private application names anywhere in code, docs or issues (`@alxia/graphql` is public).
- Every package has a README, `docs/`, and a changeset per change.

