---
'@softistx/graxia-router': patch
---

When an error of a response carries `extensions.CRITICAL_ERROR === true`, the router answers `data: null` for the whole response and keeps every error. The planner marks this way an operation it cannot answer at all: a field the supergraph gives no subgraph for, or a subgraph call left with nothing to select. The rule is part of the execution, so plugins' after-hooks read the nulled result, and it runs before masking: the planner's errors are `GraphQLError`s, which reach the client as they are, mark included, in production too; a marked error that is masked still gives `data: null`. With `forwardSubgraphErrors: 'coded'` (the production default) a subgraph's own mark is not forwarded, so a subgraph cannot null the router's response; with `'verbatim'` it is. Plugin names that start with `router:` are reserved for the plugins `createRouter` adds itself: a host plugin named so is refused with a `GraxiaConfigError`.
