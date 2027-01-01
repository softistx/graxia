# Generated files, shipped links and releases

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
