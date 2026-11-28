---
'@softistx/graxia-router': patch
---

Docs: the MCP guide says the 503 after `dispose()` has no `data.code`, documents that the MCP `drainMs` and `reload.drainMs` are independent timers, and covers a router not made by `createRouter` (`ready`, `fetch` and `refresh()` reject with a `GraxiaConfigError`, and `metadata()` throws it); troubleshooting gains the matching note.
