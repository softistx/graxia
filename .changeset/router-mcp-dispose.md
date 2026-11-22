---
'@softistx/graxia-router': patch
---

`routerMcp` is disposed with its router: `router.dispose()` stops the MCP tools (the ones still draining included) before the router closes, so the example and the guide no longer dispose of `mcp` first. `mcp.dispose()` by hand stays safe, before or after the router's, and runs once.
