---
'@softistx/graxia-router': minor
---

Add `routerMcp(router, options)` in the new `@softistx/graxia-router/mcp` subpath: an MCP server over the supergraph whose tool calls run through the router, rebuilt when the supergraph changes (a supergraph the persisted operations do not fit keeps the previous tools and is reported as `MCP_SWAP_FAILED`), with `@inaccessible` never visible and `@tag` usable in `can` through `tags`. `@softistx/graxia-mcp` is an optional peer.
