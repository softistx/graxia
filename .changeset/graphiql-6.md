---
'@softistx/graxia-graphiql': minor
---

Move the page to GraphiQL 6 (it was 4): Monaco editors replace CodeMirror, with History, Query Builder and Collections as GraphiQL 6's default tabs (Explain appears only with `explain: true`). The options are unchanged. What to know when upgrading:

- The page's Content-Security-Policy now carries `worker-src 'self'` (it was `'none'`): Monaco runs its editor, JSON and GraphQL language features in three module workers served from the page's own origin as `?graphiql-asset=` assets. A proxy or an app that overrides the page's CSP must allow same-origin workers, or the editors lose completion and validation. No `blob:` and no `'unsafe-eval'` is added.
- GraphiQL 4 tabs and history in local storage may not carry over.
- The response pane shows "Network stats need the Transport API" until the page moves from the deprecated `fetcher` to GraphiQL's `transport` API (graxia#347).
- The browser baseline is GraphiQL's browserslist `defaults`.
- The bundle is heavier (2.58 MB gzip against 0.72 MB, in a development page only) and `dist/assets` now also holds the three worker files; the manifest names them under `workers`.

Fixes #339
