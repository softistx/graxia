# @softistx/graxia-graphiql

> Released as `@graxia/graphiql` up to the last version below; the package moved to `@softistx/graxia-graphiql` in the next minor.

## 0.5.4

### Patch Changes

- 15433b2: The bundled GraphiQL is 6.1.2, with `@graphiql/toolkit` 1.2.0.

## 0.5.3

### Patch Changes

- 8bca138: Bump `@modelcontextprotocol/server` to `~2.6.0`, and rebuild the GraphiQL bundle on graphiql 6.1.1 and `@graphiql/toolkit` 1.1.0.

## 0.5.2

### Patch Changes

- 31b4452: publish publicly on npmjs
- Updated dependencies [31b4452]
  - @softistx/graxia@0.20.2

## 0.5.1

### Patch Changes

- 79bb6f3: The page now uses GraphiQL 6's transport API instead of the deprecated fetcher: the response pane shows status, time and size; no OPTIONS discovery request is sent (POST only); the CSP is unchanged; the Explain tab now shows the plan of the operation you run (it showed none for queries before). The tab is reset on every run, so a subscription, a streamed answer, a batch or a failed run shows none instead of the previous plan, and only a single response of a query or mutation sets one. SSE subscriptions keep the editor's headers and stop cleanly; with subscriptions off, running one says "this endpoint has no subscription transport". Fixes #347.

## 0.5.0

### Minor Changes

- c77f464: Move the page to GraphiQL 6 (it was 4): Monaco editors replace CodeMirror, with History, Query Builder and Collections as GraphiQL 6's default tabs (Explain appears only with `explain: true`). The options are unchanged. What to know when upgrading:
  - The page's Content-Security-Policy now carries `worker-src 'self'` (it was `'none'`): Monaco runs its editor, JSON and GraphQL language features in three module workers served from the page's own origin as `?graphiql-asset=` assets. A proxy or an app that overrides the page's CSP must allow same-origin workers, or the editors lose completion and validation. No `blob:` and no `'unsafe-eval'` is added.
  - GraphiQL 4 tabs and history in local storage may not carry over.
  - The response pane shows "Network stats need the Transport API" until the page moves from the deprecated `fetcher` to GraphiQL's `transport` API (graxia#347).
  - The browser baseline is GraphiQL's browserslist `defaults`.
  - The bundle is heavier (2.58 MB gzip against 0.72 MB, in a development page only) and `dist/assets` now also holds the three worker files; the manifest names them under `workers`.

  Fixes #339

## 0.4.4

### Patch Changes

- Updated dependencies [c9ffcf6]
  - @softistx/graxia@0.20.0

## 0.4.3

### Patch Changes

- Updated dependencies [8b3a5c7]
  - @softistx/graxia@0.19.0

## 0.4.2

### Patch Changes

- Updated dependencies [6a8624c]
- Updated dependencies [151a84e]
- Updated dependencies [8e6fecf]
  - @softistx/graxia@0.18.0

## 0.4.1

### Patch Changes

- Updated dependencies [aaf0347]
  - @softistx/graxia@0.17.0

## 0.4.0

### Minor Changes

- 5c87c6a: `graphiql()` gains `explain` and `devEvents`, both off by default. `explain: true` adds an Explain tab that sends `x-graxia-explain: 1` and shows the router's `extensions.queryPlan` (the subgraph per field, the fetch order and the durations). `devEvents: '/__graxia/dev/events'` shows composition errors from the dev event stream as a dismissable overlay that clears on recomposition. `graxia-router dev` turns both on. The content security policy is unchanged.

### Patch Changes

- 5c87c6a: The shipped docs no longer link to the repository, which is private: a link across packages is the path `node_modules/@softistx/<pkg>/docs/...`, an issue is plain text such as "graxia#225", and the host example is inlined in core's HTTP guide. `CHANGELOG.md` now ships in each tarball, so the plugin reads it from `node_modules`.
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
- Updated dependencies [5c87c6a]
  - @softistx/graxia@0.16.0

## 0.3.0

### Minor Changes

- [#170](https://github.com/softistx/graxia/pull/170) [`801a435`](https://github.com/softistx/graxia/commit/801a43525d1dc5165fe6d34ba51b676918cf10e9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The packages move to the `@softistx` scope. Nothing else changes: same code, same API, same versions line.

  | Was                | Is                          |
  | ------------------ | --------------------------- |
  | `@graxia/core`     | `@softistx/graxia`          |
  | `@graxia/envelop`  | `@softistx/graxia-envelop`  |
  | `@graxia/graphiql` | `@softistx/graxia-graphiql` |
  | `@graxia/mcp`      | `@softistx/graxia-mcp`      |
  | `@graxia/redis`    | `@softistx/graxia-redis`    |

  To migrate, replace the dependencies in `package.json` and the imports in your code (`@graxia/core/agent` becomes `@softistx/graxia/agent`). The one-liner codemod is in `packages/core/docs/guide/migrating-from-graxia-scope.md`. The old `@graxia/*` names are deprecated and receive no further releases.

### Patch Changes

- Updated dependencies [[`983095f`](https://github.com/softistx/graxia/commit/983095f56f93bc1811ee4330704deb509fe8b01e), [`801a435`](https://github.com/softistx/graxia/commit/801a43525d1dc5165fe6d34ba51b676918cf10e9)]:
  - @softistx/graxia@0.15.0

## 0.2.8

### Patch Changes

- Updated dependencies [[`f5ef13f`](https://github.com/softistx/graxia/commit/f5ef13fec198d0af098c94b97904a0e2e3053840)]:
  - @graxia/core@0.14.0

## 0.2.7

### Patch Changes

- Updated dependencies [[`9f7f3fa`](https://github.com/softistx/graxia/commit/9f7f3fac773e77a6f0738b85901bfa4f6d5ce7c7)]:
  - @graxia/core@0.13.0

## 0.2.6

### Patch Changes

- Updated dependencies [[`5c7cd1c`](https://github.com/softistx/graxia/commit/5c7cd1c2b747e9af5c379d2a8a4915b6ee9295a3)]:
  - @graxia/core@0.12.0

## 0.2.5

### Patch Changes

- Updated dependencies [[`e802b0a`](https://github.com/softistx/graxia/commit/e802b0a7c2ab281228222797e36c4e70143c0ccc)]:
  - @graxia/core@0.11.0

## 0.2.4

### Patch Changes

- Updated dependencies [[`8efc081`](https://github.com/softistx/graxia/commit/8efc081372345df50387894f77f2b36a97194f6d), [`1b7629d`](https://github.com/softistx/graxia/commit/1b7629d1445ce83ca201ae375967cb899b845ed2)]:
  - @graxia/core@0.10.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`730f845`](https://github.com/softistx/graxia/commit/730f845cb04e1cd64d1fecbc3821285ec6f03519)]:
  - @graxia/core@0.9.0

## 0.2.2

### Patch Changes

- Updated dependencies [[`b2b814f`](https://github.com/softistx/graxia/commit/b2b814f62d03c658b3948c45ba9dca1b71a6bc40), [`c7c407e`](https://github.com/softistx/graxia/commit/c7c407e43784e509b49066b2faeeae9494d9cc52), [`54aaf11`](https://github.com/softistx/graxia/commit/54aaf115cf1ec6d566e37806fb18877263d7d462)]:
  - @graxia/core@0.8.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`b0cd3ec`](https://github.com/softistx/graxia/commit/b0cd3ec4999a20ac5bb3c435483a08424a4bb7e4)]:
  - @graxia/core@0.7.0

## 0.2.0

### Minor Changes

- [#128](https://github.com/softistx/graxia/pull/128) [`8dc1b74`](https://github.com/softistx/graxia/commit/8dc1b7482c3f6501b662fe405ead76f2805f8126) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `enabled` of `graphiql()` and `apolloSandbox()` also takes a function `(request: Request) => boolean`, called for each GET the explorer would answer; `false` falls through as a disabled explorer does. A value that is neither a boolean nor a function throws a `GraxiaConfigError`. The docs now say that an unset `NODE_ENV` serves the page and show `enabled: () => myDevFlag`.

### Patch Changes

- Updated dependencies [[`5ddb586`](https://github.com/softistx/graxia/commit/5ddb5869b08d50f408ac6864a53a0c4652097c0d), [`8397f98`](https://github.com/softistx/graxia/commit/8397f98a041b82e231ef33a667876df61082dcf0), [`83904e4`](https://github.com/softistx/graxia/commit/83904e4657269574b55f6b0a61c36d44d380975e), [`178a736`](https://github.com/softistx/graxia/commit/178a736f2d0ac489ce054184150aecab9a78149e)]:
  - @graxia/core@0.6.3

## 0.1.2

### Patch Changes

- [#103](https://github.com/softistx/graxia/pull/103) [`33ef321`](https://github.com/softistx/graxia/commit/33ef3215c1efaabcb615c1484134d720a0310a11) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The docs link to other packages' pages and to the repository roadmap with absolute GitHub URLs, so the links work on the npm page.
- Updated dependencies [[`33ef321`](https://github.com/softistx/graxia/commit/33ef3215c1efaabcb615c1484134d720a0310a11), [`33ef321`](https://github.com/softistx/graxia/commit/33ef3215c1efaabcb615c1484134d720a0310a11), [`33ef321`](https://github.com/softistx/graxia/commit/33ef3215c1efaabcb615c1484134d720a0310a11)]:
  - @graxia/core@0.6.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`6ec2589`](https://github.com/softistx/graxia/commit/6ec2589e1de9241b8d6fc52de73a66ef629bd0e1), [`6ec2589`](https://github.com/softistx/graxia/commit/6ec2589e1de9241b8d6fc52de73a66ef629bd0e1)]:
  - @graxia/core@0.5.0

## 0.1.0

### Minor Changes

- [#84](https://github.com/softistx/graxia/pull/84) [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Apollo Sandbox option: `apolloSandbox()` plugin serving Apollo's embeddable Sandbox from the endpoint, with a per-page CSP naming only Apollo's two hosts, development only by default. `graphiql()` and `apolloSandbox()` cannot both be enabled on one instance.

- [#84](https://github.com/softistx/graxia/pull/84) [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - GraphiQL page, bundled for a strict CSP: `graphiql()` plugin serving GraphiQL 4 from the endpoint itself, with no CDN or external URL, development only by default.

### Patch Changes

- Updated dependencies [[`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9), [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9), [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9), [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9), [`7731216`](https://github.com/softistx/graxia/commit/7731216aa371de460c0360a461902363d1586681), [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9), [`ce91d85`](https://github.com/softistx/graxia/commit/ce91d850a918083960a2e40d0297652003312fa9)]:
  - @graxia/core@0.4.0
