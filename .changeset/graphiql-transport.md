---
'@softistx/graxia-graphiql': patch
---

The page now uses GraphiQL 6's transport API instead of the deprecated fetcher: the response pane shows status, time and size; no OPTIONS discovery request is sent (POST only); the CSP is unchanged; the Explain tab now shows the plan of the operation you run (it showed none for queries before). The tab is reset on every run, so a subscription, a streamed answer, a batch or a failed run shows none instead of the previous plan, and only a single response of a query or mutation sets one. SSE subscriptions keep the editor's headers and stop cleanly; with subscriptions off, running one says "this endpoint has no subscription transport". Fixes #347.
