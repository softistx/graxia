---
'@softistx/graxia-router': minor
---

The config loader moves to a `@softistx/graxia-router/config` subpath, so the main entry no longer loads `zod`. Migration: import `parseRouterConfig` and `loadRouterConfig` from `@softistx/graxia-router/config` instead of `@softistx/graxia-router`. `defineRouterConfig` and the `RouterConfig` and `ServerConfig` types stay exported from the main entry (and from `./config`).
