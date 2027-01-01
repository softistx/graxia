# Divergences from nxgt-data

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
  TypeScript 7; `scripts/plugin-index.ts` uses its compiler API from
  `typescript/async` (the `sync` one needs a pipe file descriptor Bun does not
  expose).
- **`ci.yml`**: one light job on `pull_request` to `develop` and `feat/**`; no
  service caches (Redis specs, when they land, skip without `REDIS_URL`).
  No `nightly.yml` or `nxgt-versions.yml` yet.
- **`examples/host-embedding`** is a private workspace member, never published: the root `test` runs it after the packages (`bun run --filter './examples/*' test`), and it needs `bun run build` first (it imports `@softistx/graxia`'s `dist`). `.changeset/config.json` keeps private packages out of versioning and tags.
- **`examples/federation`** is the second private workspace member: three subgraphs (users, products, reviews) and a router, with the same run rule as host-embedding (`bun run build` first). Its spec covers a query across all three, a federated subscription, signed calls and MCP through `routerMcp`; `bun run dev` there runs `graxia-router dev`. It reads the packages' `dist`, so a change to the router or the federation package that breaks it fails the root `test`.
- **`plugins/graxia`** carries a generated package index (see "Generated files").
