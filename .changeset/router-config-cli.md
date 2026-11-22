---
'@softistx/graxia-router': minor
---

Adds `defineRouterConfig`, `loadRouterConfig` and `parseRouterConfig` (a zod-checked `graxia-router.config.ts`, errors naming the key path and a fix), the `graxia-router` bin (`start`, `compose [--out] [--check <previous>]`, `check`, exit codes 0, 1 and 2), and the `health` option that answers `/healthz` and `/readyz` in `router.serve` (on dispose the listener stays up for `health.drainDelayMs`, 1 s by default, while `/readyz` answers 503 `disposing`).
