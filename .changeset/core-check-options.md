---
'@softistx/graxia': minor
'@softistx/graxia-router': minor
---

Add `checkGraxiaOptions` to `@softistx/graxia`: it runs the option checks of `createGraxia` without a schema and without calling any plugin `setup`. `createRouter` uses it, so a wrong forwarded option (`path`, `limits`, `plugins`, …) now throws a `GraxiaConfigError` from `createRouter` instead of rejecting `router.ready` when the supergraph is composed at start or read from a file or a url.
