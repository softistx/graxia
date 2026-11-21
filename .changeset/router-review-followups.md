---
'@softistx/graxia-router': patch
'@softistx/graxia-federation': patch
'@softistx/graxia': patch
---

Router review follow-ups.

- `router.dispose()` called while the router is still composing its subgraphs gives up the pending SDL reads at once instead of waiting for them; `router.ready` rejects with `The router was disposed before it composed its subgraphs: create it again.`, nothing is reported to `onUnexpected`, and requests answer `503` `SHUTTING_DOWN`.
- `onUnexpected` (when it is a function) is called once per failed subgraph call, not once per field the failure reached, and once for each hidden error of a subgraph response that joined several.
- An unknown `forwardSubgraphErrors` value throws from `createRouter` with `subgraphs` too, instead of rejecting `router.ready`.
- The body of a redirect answer from a subgraph is cancelled before the call is refused, so its connection is released.
- The `timeout` refusal quotes a string value (`got "30"`), so it does not read as the number.
- Docs: the troubleshooting pages list the plain-POST subscription refusal and the missing headings, the errors guide says what `'coded'` shows outside production, the federation pages read environment variables as `process.env['X']`, and the context guide of `@softistx/graxia` shows a wrapper that keeps `createGraxia`'s context check.
