---
'@softistx/graxia-router': minor
---

Mask the failures of the query planner, including the ones a delegation relocated to an entity step. An error the planner itself raised (`Was not able to find any options for …`, `Failed to create a gateway request. …`, marked `extensions.CRITICAL_ERROR`) is now the router-coded `SUBGRAPH_PLAN_FAILED`, with a `fix` (compose the supergraph again). On a masked router (the default) the client reads `Unexpected error.` with a correlation id, and the failure goes to `onUnexpected` as a `PlanFailedError` (new export, `code: 'SUBGRAPH_PLAN_FAILED'`, the planner's error in `cause`; branch on `error.code`); on an unmasked one it reads the message, `extensions.code` and `extensions.fix`. The response is still `data: null`. The `CRITICAL_ERROR` mark is no longer on the client's error: it is an internal detail, and `data: null` is the rule's whole effect. A subgraph's own error is not touched.
