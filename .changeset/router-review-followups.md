---
'@softistx/graxia-router': patch
---

Router review follow-ups.

- `router.dispose()` called while the router is still composing its subgraphs gives up the pending SDL reads at once instead of waiting for them; `router.ready` rejects with `The router was disposed before it composed its subgraphs: create it again.`, nothing is reported to `onUnexpected`, requests answer `503` `SHUTTING_DOWN`, and `router.execute` rejects with a `GraxiaExecuteError`, `Server is shutting down.`
- `onUnexpected` (when it is a function) is called once per failed subgraph call, not once per field the failure reached, and once for each hidden error of a subgraph response that joined several when the first of them is hidden; the rest is #230.
- An unknown `forwardSubgraphErrors` value throws from `createRouter` with `subgraphs` too, instead of rejecting `router.ready`.
- The body of a redirect answer from a subgraph is cancelled before the call is refused, so its connection is released.
- The `timeout` refusal quotes a string value (`got "30"`), so it does not read as the number.
- Docs: the troubleshooting pages list the plain-POST subscription refusal and the missing headings, and the errors guide says what `'coded'` shows outside production.
