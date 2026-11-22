---
'@softistx/graxia-router': minor
---

Add `routerMcp(router, options)` in the new `@softistx/graxia-router/mcp` subpath: an MCP server over the supergraph whose tool calls run through the router, rebuilt when the supergraph changes (each tool runs on the generation it was built for; a supergraph the persisted operations do not fit stops the previous tools, answers 503 with `MCP_SWAP_FAILED` and is reported), with `@inaccessible` never visible and `@tag` usable in `can` through `tags`. `@softistx/graxia-mcp` is an optional peer.
