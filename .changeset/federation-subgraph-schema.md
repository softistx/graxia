---
'@softistx/graxia-federation': minor
---

`createSubgraphSchema` builds an Apollo Federation v2 subgraph from SDL: it reads the federation `@link` (v2.0 to v2.9, imports, `as:` renames, the `federation__` prefix), adds the directive definitions of that version, and serves `_service { sdl }` with the document as written. `federationDirectives(version)` gives the directives for a hand-built schema. Errors about the SDL start with `file:line:column`.
