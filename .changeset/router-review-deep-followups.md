---
'@softistx/graxia-router': patch
---

Deep-review follow-ups for the first release.

- `graxia-router --version` no longer drags the whole manifest into `dist/cli/bin.js`: the bin read `package.json` through a default JSON import, so the bundle held its `workspace:^` ranges and the repository url. It now imports only `version`.
- The router warns once per supergraph (through `onUnexpected`, else `console.warn` outside production) when `@graphql-tools/stitch`'s `extensions.stitchingInfo` is missing or has another shape, since entity steps are then not reported to `onPlan`.
- Docs: the troubleshooting page lists the `supergraph.url` scheme refusal and the `routerMcp` refusal of a router not made by `createRouter`; `cli.md` says `dev` listens on `127.0.0.1` unless `server.hostname` is set.
