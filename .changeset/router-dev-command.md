---
'@softistx/graxia-router': minor
---

`graxia-router dev` runs the config's subgraph commands (their output prefixed with the subgraph's name, killed on exit), composes, serves the router and composes again, debounced, when an SDL file changes. A composition error prints with its file, line and fix and goes out on a server-sent event stream (`/__graxia/dev/events`) that only `dev` serves; the last good supergraph keeps serving and a fix is announced as `recovered`. The config gains a `dev` block (`sdl`, `watch`, `debounceMs`, `events`, `commands`) and the `DevConfig` and `DevCommand` types.
