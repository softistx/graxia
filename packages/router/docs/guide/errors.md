# Errors and masking

A failure in one subgraph does not fail the response. The field that needed it is `null` (or its nearest
nullable parent, by GraphQL's rules), the error says where, and the other subgraphs' data is returned.

What a client reads of that error depends on core's `maskErrors`, read once when `createRouter` is called: masked unless it is `false`, whatever `NODE_ENV` says. `NODE_ENV` is not read for this.

- [In short](#in-short)
- [Errors a subgraph returns](#errors-a-subgraph-returns)
- [`forwardSubgraphErrors`](#forwardsubgrapherrors)
- [Errors that null the whole response](#errors-that-null-the-whole-response)
- [Calls that fail](#calls-that-fail)
- [Logging what was masked](#logging-what-was-masked)

## In short

| What happened                                                                | `maskErrors: false` (unmasked)              | Default (masked)                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| A subgraph returned an error with a code of its own (`NOT_FOUND`…)           | forwarded as is, plus `extensions.subgraph` | forwarded: `message`, `path`, `extensions.code`, `extensions.fix` |
| A subgraph returned an error without a code, or with `INTERNAL_SERVER_ERROR` | forwarded as is, plus `extensions.subgraph` | masked, and reported to `onUnexpected`                            |
| The call failed (`SUBGRAPH_UNAVAILABLE`, `_TIMEOUT`, `_BAD_RESPONSE`)        | its own error, with `subgraph` and a `fix`  | masked, and reported to `onUnexpected`                            |

"Masked" is core's masking of any unexpected error: `Unexpected error.`, `INTERNAL_SERVER_ERROR`, a `fix`
and a `correlationId`, and nothing of the original.

## Errors a subgraph returns

With `maskErrors: false` the `errors` of a subgraph's response are forwarded as the subgraph wrote them, with a
`path` in the client's operation, and the router adds `extensions.subgraph`:

```json
{
	"data": { "order": null },
	"errors": [
		{
			"message": "Order not found.",
			"path": ["order"],
			"extensions": {
				"code": "NOT_FOUND",
				"fix": "Check the id.",
				"subgraph": "orders"
			}
		}
	]
}
```

By default the router does not trust a subgraph to have masked its own errors. It
forwards an error only when the subgraph gave it an `extensions.code` (a string) other than
`INTERNAL_SERVER_ERROR`, and keeps four things of it: `message`, `path`, `extensions.code` and
`extensions.fix` (when it is a string). Every other extension is dropped, a `stacktrace`, an `exception`
and a `subgraph` the subgraph set itself included:

```json
{
	"data": { "order": null },
	"errors": [
		{
			"message": "Order not found.",
			"path": ["order"],
			"extensions": { "code": "NOT_FOUND", "fix": "Check the id." }
		}
	]
}
```

Every other error is masked: one without a code (what a server that masks nothing returns for a crash:
a driver's message, a connection string, a stack) and one coded `INTERNAL_SERVER_ERROR` (what a graxia
subgraph returns for a crash it masked itself). The client reads:

```json
{
	"message": "Unexpected error.",
	"path": ["order"],
	"extensions": {
		"code": "INTERNAL_SERVER_ERROR",
		"fix": "Retry later; quote the correlationId when you report it.",
		"correlationId": "0f9c…"
	}
}
```

and `onUnexpected` receives a `SubgraphError` whose `code` is `INTERNAL_SERVER_ERROR`, whose `subgraph`
names the subgraph and whose `cause` is the error as the subgraph returned it.

A code is the subgraph's statement that the message is written for clients. Give your expected errors a
code in the subgraph (`exposedError('NOT_FOUND', …)` in a graxia subgraph) and they cross the router in
every environment.

## `forwardSubgraphErrors`

| Value        | What a client reads of an error a subgraph returned                                   | Default                      |
| ------------ | ------------------------------------------------------------------------------------- | ---------------------------- |
| `'coded'`    | coded errors only, reduced to `message`, `path`, `code` and `fix`; the rest is masked | by default                   |
| `'verbatim'` | every error, as the subgraph wrote it                                                 | when `maskErrors` is `false` |

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

// Staging, where the team wants to read subgraph errors while core stays masked.
const router = createRouter({ supergraph, forwardSubgraphErrors: 'verbatim' });
```

**The risk of `'verbatim'` on a public router.** The router then publishes whatever a subgraph puts in
`errors`. That is safe only while every subgraph masks its own errors. A subgraph that does not (a
server in another framework, a graxia subgraph whose `maskError` was replaced) shows its exception messages, stack traces and extensions, with the host names, queries and
credentials they may hold, to every client of the router. One such subgraph is enough. Keep `'coded'` on
a public router.

With `maskErrors: false`, `'coded'` shows locally what masked clients will read of the
errors a subgraph returned. It does not hide a call that failed: with `maskErrors: false` such a call still
shows its `SUBGRAPH_*` code, with `extensions.subgraph` (the subgraph's name), `extensions.status` (the
status it answered, when it answered) and a `fix`. Only a masked router (the default) hides those.
`extensions.subgraph` is added in `'verbatim'` on an unmasked router only, so the names of your services
stay out of public responses.

## Errors that null the whole response

Some errors mean the router could not answer the operation at all, not that one field failed: the
supergraph gives no subgraph that can resolve a field
(`Was not able to find any options for …: This shouldn't have happened.`), or a call to a subgraph was
left with nothing to select (`Failed to create a gateway request. …`). The planner marks them with
`extensions.CRITICAL_ERROR: true`. They point at a supergraph that does not match its subgraphs: compose
it again.

When an error of a response carries `extensions.CRITICAL_ERROR === true`, the router answers
`data: null` and keeps every error, the unmarked ones too. The rules around it:

- **Any other error** keeps graphql's rule: its field is `null` (or its nearest nullable parent), and the
  rest of `data` stays.
- **Plugins.** The rule is part of the execution itself: a plugin's `onExecute` after-hook reads the
  result with `data: null` already, and a result it decorates keeps it. It also applies to what an
  execute function set by a plugin (`setExecuteFn`) answers. A plugin that answers from its `onExecute`
  hook with `setResult` (a response cache) skips execution and the rule with it: that plugin has the last
  word.
- **The router codes it.** The planner's own error is replaced by `SUBGRAPH_PLAN_FAILED` and loses its
  mark; see [planner failures](#planner-failures) below.
- **A subgraph's own mark.** With `'coded'`, an error a subgraph returned loses every extension but
  `code` and `fix`, the mark included: a subgraph cannot null the router's response. With `'verbatim'`
  the mark is forwarded like the rest, and nulls the response. `'verbatim'` is the default on an unmasked
  router (`graxia-router dev` is one), so in development any subgraph that returns a marked error nulls the response.

### Planner failures

With `maskErrors: false` the client reads the planner's message, the code and a `fix`:

```json
{
	"data": null,
	"errors": [
		{
			"message": "Was not able to find any options for id: This shouldn't have happened.",
			"path": ["node"],
			"extensions": {
				"code": "SUBGRAPH_PLAN_FAILED",
				"fix": "The supergraph does not match its subgraphs: compose it again from the subgraphs' own SDL (composeSupergraph, or graxia-router compose) and reload the router."
			}
		}
	]
}
```

On a masked router (the default) the planner's wording and the field's name stay on the server: the
client reads `Unexpected error.` with a correlation id, still with `data: null`, and the failure goes to
`onUnexpected` as a `PlanFailedError` (`code: 'SUBGRAPH_PLAN_FAILED'`, the planner's error in `cause`),
so a corrupted supergraph in production gives the operator a signal. An error a subgraph returned is
never read as the planner's, and is not coded. The rule is applied before the errors are masked, so it
does not depend on what masking leaves.

| code                   | when                                                                      | `extensions` |
| ---------------------- | ------------------------------------------------------------------------- | ------------ |
| `SUBGRAPH_PLAN_FAILED` | the query planner could not plan a field (no call was made): `data: null` | `fix`        |

| `PlanFailedError` field | what it holds                                           |
| ----------------------- | ------------------------------------------------------- |
| `code`                  | always `SUBGRAPH_PLAN_FAILED`                           |
| `message`               | the planner's message, which the client never reads     |
| `cause`                 | the planner's own error, with its `CRITICAL_ERROR` mark |

## Calls that fail

| code                    | when                                                                                         | `extensions`                 |
| ----------------------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| `SUBGRAPH_UNAVAILABLE`  | the connection failed, or 502, 503 or 504 without a GraphQL body                             | `subgraph`, `fix`, `status`? |
| `SUBGRAPH_TIMEOUT`      | no answer within the timeout, body included                                                  | `subgraph`, `fix`            |
| `SUBGRAPH_BAD_RESPONSE` | a body that is not a GraphQL response, over `maxResponseBytes`, or a redirect (not followed) | `subgraph`, `fix`, `status`  |

A GraphQL response is a JSON object whose `data` is an object or `null`, whose `errors`, when present, is
a list of objects with a string `message`, and which has at least one error when it has no `data`. Such a
body is read whatever the HTTP status, so a subgraph that refuses with a 401 and `errors` gives its own
error, not `SUBGRAPH_BAD_RESPONSE`.

With `maskErrors: false` the client reads them:

```json
{
	"message": "The users subgraph did not answer within 10000 ms.",
	"path": ["me"],
	"extensions": {
		"code": "SUBGRAPH_TIMEOUT",
		"subgraph": "users",
		"fix": "Make the subgraph answer faster, or raise subgraphTimeoutMs (or the timeoutMs of this subgraph) in createRouter."
	}
}
```

By default they are masked like any unexpected error, whatever `forwardSubgraphErrors`
says, and the response names no subgraph.

## Logging what was masked

Everything the router masks goes to `onUnexpected` as a `SubgraphError` (a failed or refused subgraph
call) or a `PlanFailedError` (the query planner failed), with the correlation id the client received. When `onUnexpected` is a function, it is called once per failure, not once per field: a
call that failed behind several fields (one `_entities` call for twenty entities) masks an error at each
of them and is reported once. A subgraph response that held several errors the router does not forward
reports each of them, though the field shows one, whether its first error is forwarded or not; an error
that matches no field (a `path` the response has no field for) is reported too, once the operation has run.
Those reports carry the request's id like core's. The errors of a subscription's events, and of `@defer`
or `@stream` chunks that arrive after the first result, are not watched: only a hidden error a field
carries reaches `onUnexpected` there.

```ts
import { createRouter, SubgraphError } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const failures = new Map<string, number>();

const router = createRouter({
	supergraph,
	onUnexpected(error, { correlationId }) {
		if (error instanceof SubgraphError) {
			const key = `${error.subgraph}:${error.code}`;
			failures.set(key, (failures.get(key) ?? 0) + 1);
			console.error(correlationId, key, error.status, error.cause);
		} else if ((error as { code?: unknown }).code === 'SUBGRAPH_PLAN_FAILED')
			// The supergraph does not match its subgraphs: compose it again.
			console.error(correlationId, 'plan failed', error);
		else console.error(correlationId, error);
	},
});
```

| `SubgraphError` field | what it holds                                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`                | `SUBGRAPH_UNAVAILABLE`, `SUBGRAPH_TIMEOUT`, `SUBGRAPH_BAD_RESPONSE`, or `INTERNAL_SERVER_ERROR` for an error the subgraph returned and the router did not forward |
| `subgraph`            | the subgraph's name, as composed                                                                                                                                  |
| `status`              | the HTTP status, when the subgraph answered                                                                                                                       |
| `cause`               | Bun's error for a failed call, or the error as the subgraph returned it                                                                                           |

A `PlanFailedError` (fields in [planner failures](#planner-failures)) has `code === 'SUBGRAPH_PLAN_FAILED'`;
testing `error.code` rather than `instanceof` survives a second copy of the package.

`ROUTER_ERROR_CODES` lists the three `SUBGRAPH_*` codes of a failed call; `SUBGRAPH_PLAN_FAILED` is
declared apart, as a code core's `GraxiaErrorCodes` knows, and is never a `SubgraphError` code. `maskError`
of `createGraxia` still replaces the masker.
