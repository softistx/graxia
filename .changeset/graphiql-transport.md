---
'@softistx/graxia-graphiql': patch
---

The page now uses GraphiQL 6's transport API instead of the deprecated fetcher: the response pane shows status, time and size; no OPTIONS discovery request is sent (POST only); the CSP is unchanged; the Explain tab now shows the plan of the operation you run (it showed none for queries before). Fixes #347.
