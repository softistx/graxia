# Troubleshooting

The errors a consumer can hit, headed by the message as it appears. The first part lists the errors a
client reads in a response, by `extensions.code`; the second the `GraxiaConfigError`s `createRouter` throws
when it is called, and the ones `router.ready` rejects with when the router composes its subgraphs at
start; the third the errors of [router plugins](./guide/router-plugins.md); the fourth the errors of
[the config file and the CLI](#the-router-config-and-the-cli).

**Responses**

- [The users subgraph could not be reached at http://…](#the-users-subgraph-could-not-be-reached-at-http-subgraph_unavailable)
- [The users subgraph could not be reached in process](#the-users-subgraph-could-not-be-reached-in-process-subgraph_unavailable)
- [The users subgraph is unavailable: its endpoint answered 503](#the-users-subgraph-is-unavailable-its-endpoint-answered-503-subgraph_unavailable)
- [The users subgraph did not answer within 30000 ms](#the-users-subgraph-did-not-answer-within-30000-ms-subgraph_timeout)
- [The users subgraph answered 200 with a body that is not a GraphQL response](#the-users-subgraph-answered-200-with-a-body-that-is-not-a-graphql-response-subgraph_bad_response)
- [The users subgraph answered 307, a redirect, which the router does not follow](#the-users-subgraph-answered-307-a-redirect-which-the-router-does-not-follow-subgraph_bad_response)
- [Unexpected error. for an error the subgraph returned](#unexpected-error-for-an-error-the-subgraph-returned-internal_server_error)
- [A subgraph error is masked in development, or `queryPlan` is missing after an upgrade](#a-subgraph-error-is-masked-in-development-or-queryplan-is-missing-after-an-upgrade)
- [An error of a subgraph has lost its extensions](#an-error-of-a-subgraph-has-lost-its-extensions)
- [Was not able to find any options for \<field>: This shouldn't have happened.](#was-not-able-to-find-any-options-for-field-this-shouldnt-have-happened)
- [The \<name> subgraph could not be reached \<where>. (`SUBGRAPH_UNAVAILABLE`, on a subscription)](#the-name-subgraph-could-not-be-reached-where-subgraph_unavailable-on-a-subscription)
- [The \<name> subgraph's socket failed while the subscription was open. (`SUBGRAPH_UNAVAILABLE`)](#the-name-subgraphs-socket-failed-while-the-subscription-was-open-subgraph_unavailable)
- [The \<name> subgraph closed the subscription before completing it. (`SUBGRAPH_UNAVAILABLE`)](#the-name-subgraph-closed-the-subscription-before-completing-it-subgraph_unavailable)
- [The \<name> subscription is more than 1000 results ahead of its client. (`SUBGRAPH_UNAVAILABLE`)](#the-name-subscription-is-more-than-1000-results-ahead-of-its-client-subgraph_unavailable)
- [The \<name> subscription is more than 8388608 bytes ahead of its client. (`SUBGRAPH_UNAVAILABLE`)](#the-name-subscription-is-more-than-8388608-bytes-ahead-of-its-client-subgraph_unavailable)
- [The \<name> subgraph refused the connection (code 4401) (`SUBGRAPH_UNAVAILABLE`)](#the-name-subgraph-refused-the-connection-code-4401-subgraph_unavailable)
- [subgraphs.\<name>.subscriptions must be 'sse' or 'ws' (`GraxiaConfigError`)](#subgraphsnamesubscriptions-must-be-sse-or-ws-graxiaconfigerror)
- [subgraphs.\<name>.subscriptions is 'ws', but \<name> is an app of this process (`GraxiaConfigError`)](#subgraphsnamesubscriptions-is-ws-but-name-is-an-app-of-this-process-graxiaconfigerror)
- [Subscriptions are served over server-sent events … or WebSocket](#subscriptions-are-served-over-server-sent-events-send-accept-textevent-stream-or-websocket-graphql-transport-ws-subscription_not_supported)
- [The subscription operation is not supported by the schema](#the-subscription-operation-is-not-supported-by-the-schema-graphql_validation_failed)
- [A subgraph does not receive a header of the client](#a-subgraph-does-not-receive-a-header-of-the-client)
- [A subgraph refuses the router: SUBGRAPH_TOKEN_REQUIRED or SUBGRAPH_TOKEN_INVALID](#a-subgraph-refuses-the-router-subgraph_token_required-or-subgraph_token_invalid)
- [A deferred part arrives with the rest](#a-deferred-part-arrives-with-the-rest)
- [@stream on a root field answers STREAM_ON_ROOT_FIELD_NOT_SUPPORTED](#stream-on-a-root-field-answers-stream_on_root_field_not_supported)
- [A `@defer` on a value type arrives in the first payload](#a-defer-on-a-value-type-arrives-in-the-first-payload)

**`createRouter`**

- [createRouter needs the supergraph option … or the subgraphs option](#createrouter-needs-the-supergraph-option-the-supergraph-sdl-as-a-string-or-the-subgraphs-option-the-subgraphs-to-compose-at-start-by-name)
- [createRouter needs the supergraph option: the supergraph SDL, as a string](#createrouter-needs-the-supergraph-option-the-supergraph-sdl-as-a-string)
- [The supergraph option is not valid GraphQL SDL](#the-supergraph-option-is-not-valid-graphql-sdl-)
- [The supergraph option is not a supergraph](#the-supergraph-option-is-not-a-supergraph-it-has-no-join__graph-enum-naming-the-subgraphs)
- [The supergraph names no subgraph for USERS / has two subgraphs named "users"](#the-supergraph-names-no-subgraph-for-users-its-join__graph-has-no-name)
- [The supergraph cannot be served](#the-supergraph-cannot-be-served-)
- [The users subgraph has no usable url](#the-users-subgraph-has-no-usable-url--the-router-calls-subgraphs-over-http-or-https)
- [The subgraphs option names "billing"](#the-subgraphs-option-names-billing-which-the-supergraph-does-not-have)
- [subgraphs.users must be an app, { app } or { url }](#subgraphsusers-must-be-an-app-an-object-with-a-fetch-function--app--or--url-)
- [subgraphs.users.path must start with "/"](#subgraphsuserspath-must-start-with--like-the-path-option-of-the-app-got-graphql)
- [The keys option of createRouter must be a subgraph key or a key set](#the-keys-option-of-createrouter-must-be-a-subgraph-key--kid-secret--or-a-key-set--current-previous-)
- [The secret of the subgraph key "2026-11" must be at least 32 bytes](#the-secret-of-the-subgraph-key-2026-11-must-be-at-least-32-bytes-generate-one-with-cryptogetrandomvaluesnew-uint8array32)
- [The signing option of createRouter needs the keys option](#the-signing-option-of-createrouter-needs-the-keys-option-without-a-key-no-call-is-signed)
- [signing.version must be 1 or 2](#signingversion-must-be-1-or-2-not-3)
- [signing.ttlSeconds must be a positive number of seconds](#signingttlseconds-must-be-a-positive-number-of-seconds-such-as-30)
- [signing.skipHeaders must be an array of header names](#signingskipheaders-must-be-an-array-of-header-names-such-as-x-request-id)
- [signing.skipHeaders holds "x tenant", which is not a header name](#signingskipheaders-holds-x-tenant-which-is-not-a-header-name)
- [signing.skipHeaders names 33 headers; at most 32](#signingskipheaders-names-33-headers-at-most-32)
- [The calls to a subgraph would be signed over 33 headers](#the-calls-to-a-subgraph-would-be-signed-over-33-headers-a-v2-token-covers-at-most-32)
- [The header "x-…" is over 128 characters](#the-header-x--is-over-128-characters-which-a-v2-token-cannot-cover)
- [Every call is refused after upgrading the router, behind a proxy](#every-call-is-refused-after-upgrading-the-router-behind-a-proxy)
- [The propagate option of createRouter must be { headers?, responseHeaders?, perSubgraph? }](#the-propagate-option-of-createrouter-must-be--headers-responseheaders-persubgraph--each-list-an-array-of-header-names)
- [propagate.headers cannot forward "connection"](#propagateheaders-cannot-forward-connection-it-is-a-hop-by-hop-header-which-belongs-to-one-connection)
- [propagate.responseHeaders cannot send back "content-length"](#propagateresponseheaders-cannot-send-back-content-length-the-router-sets-it-itself-on-its-response)
- [propagate.perSubgraph names "billing"](#propagatepersubgraph-names-billing-which-the-supergraph-does-not-have-its-subgraphs-are-users-products)
- [subgraphs.users has both app and url](#subgraphsusers-has-both-app-and-url-an-app-is-called-in-this-process-and-gives-its-own-sdl)
- [The router has not started yet](#the-router-has-not-started-yet-await-routerready-before-using-routerschema)
- [supergraph must be the SDL as a string, { file } or { url }](#supergraph-from-a-file-or-a-url)
- [The supergraph url redirected to a url that is not a url, or not http or https](#the-router-could-not-read-the-supergraph-url--it-redirected-to-x-which-is-not-a-url)
- [The router could not read the supergraph file or url](#the-router-could-not-read-the-supergraph-file-or-url)
- [This router has no file or url to read again](#this-router-has-no-file-or-url-to-read-again)
- [The router was disposed while it reloaded](#the-router-was-disposed-while-it-reloaded)
- [A reload reports could not reload its supergraph](#a-reload-reports-could-not-reload-its-supergraph)
- [The router could not stop what was built on it](#the-router-could-not-stop-what-was-built-on-it)
- [The router was disposed before it composed its subgraphs](#the-router-was-disposed-before-it-composed-its-subgraphs-create-it-again)
- [The subgraphs do not compose (1 error).](#the-subgraphs-do-not-compose-1-error)
- [composeSupergraph needs the optional peer "@theguild/federation-composition"](#composesupergraph-needs-the-optional-peer-theguildfederation-composition-which-is-not-installed-run-bun-add-theguildfederation-composition)
- [The router could not read the SDL of the users subgraph](#the-router-could-not-read-the-sdl-of-the-users-subgraph-)
- [subgraphTimeoutMs must be a whole number of milliseconds](#subgraphtimeoutms-must-be-a-whole-number-of-milliseconds-from-1-to-2147483647-got-0)
- [forwardSubgraphErrors must be 'coded' or 'verbatim'](#forwardsubgrapherrors-must-be-coded-or-verbatim-got-all)
- [planCache must be false or an object](#plancache-must-be-false-or-an-object-graxiaconfigerror)
- [planCache.max must be a whole number of at least 1](#plancachemax-must-be-a-whole-number-of-at-least-1-graxiaconfigerror)
- [planCache.ttlMs must be a whole number of at least 1](#plancachettlms-must-be-a-whole-number-of-at-least-1-graxiaconfigerror)
- [planCache.warmup.top must be a whole number of at least 1](#plancachewarmuptop-must-be-a-whole-number-of-at-least-1-graxiaconfigerror)
- [planCache.warmup.budgetMs must be a whole number of at least 1](#plancachewarmupbudgetms-must-be-a-whole-number-of-at-least-1-graxiaconfigerror)
- [planCache.store must be a KeyValueCache](#plancachestore-must-be-a-keyvaluecache-graxiaconfigerror)
- [planCache.keyPrefix must be a non-empty string](#plancachekeyprefix-must-be-a-non-empty-string-graxiaconfigerror)
- [router.explain: the document is not valid GraphQL](#routerexplain-the-document-is-not-valid-graphql-graxiaconfigerror)
- [router.explain: the document is not valid against the supergraph](#routerexplain-the-document-is-not-valid-against-the-supergraph-graxiaconfigerror)
- [router.explain: the document has several operations or none](#routerexplain-the-document-has-several-operations-or-none-graxiaconfigerror)
- [router.explain: the document has no operation named](#routerexplain-the-document-has-no-operation-named-graxiaconfigerror)
- [router.explain: a subscription has no plan to explain](#routerexplain-a-subscription-has-no-plan-to-explain-graxiaconfigerror)
- [plugin "auth" needs context.user, which nothing provides](#graxia-plugin-auth-needs-contextuser-which-nothing-provides)

**Router plugins**

- [Plugin "registry" failed during setup: its onSupergraph hook threw: …](#plugin-registry-failed-during-setup-its-onsupergraph-hook-threw-)
- [Plugin "slow" onPlan must be synchronous: it returned a promise](#plugin-slow-onplan-must-be-synchronous-it-returned-a-promise)
- [A subgraph call was made without the context of its operation](#a-subgraph-call-was-made-without-the-context-of-its-operation-so-the-router-cannot-forward-its-headers-or-run-its-plugins)

**The router config and the CLI**

- [router config: subgraphs.products.url must be an absolute http(s) URL](#router-config-subgraphsproductsurl-must-be-an-absolute-https-url-with-no-credentials-such-as-httpsproductsinternalgraphql-graxiaconfigerror)
- [router config: \<key> has no key "\<name>"](#router-config-key-has-no-key-name-did-you-mean-other-graxiaconfigerror)
- [router config: needs a supergraph or subgraphs](#router-config-needs-a-supergraph-the-sdl--file--or--url--or-subgraphs-graxiaconfigerror)
- [router config: signing needs keys](#router-config-signing-needs-keys-graxiaconfigerror)
- [router config: no graxia-router.config.ts …](#router-config-no-graxia-routerconfigts-graxia-routerconfigjs-graxia-routerconfigmjs-in-dir)
- [router config: the file \<path> does not exist](#router-config-the-file-path-does-not-exist)
- [router config: \<file> has no default export / could not be imported](#router-config-file-has-no-default-export--could-not-be-imported)
- [health.livePath must be a path that starts with "/"](#healthlivepath-must-be-a-path-that-starts-with--graxiaconfigerror)
- [health must be true, false or an object](#health-must-be-true-false-or-an-object-graxiaconfigerror)
- [health.livePath and health.readyPath must differ](#healthlivepath-and-healthreadypath-must-differ-graxiaconfigerror)
- [health.drainDelayMs must be a whole number of milliseconds](#healthdraindelayms-must-be-a-whole-number-of-milliseconds-from-0-to-60000-graxiaconfigerror)
- [serve.routes: "\<route>" must be a path that starts with "/"](#serveroutes-route-must-be-a-path-that-starts-with--graxiaconfigerror)
- [serve.routes: "\<route>" is a path of the router (it covers "\<path>")](#serveroutes-route-is-a-path-of-the-router-it-covers-path-graxiaconfigerror)
- [graxia-router: unknown command / does not take / needs a value](#graxia-router-unknown-command-name--command-does-not-take-flag--flag-needs-a-value)
- [graxia-router: PORT must be a whole number from 0 to 65535](#graxia-router-port-must-be-a-whole-number-from-0-to-65535-got-abc)
- [router config: compose needs the subgraphs option](#router-config-compose-needs-the-subgraphs-option-the-supergraph-option-is-already-composed)
- [compose --check: cannot read \<file>](#compose---check-cannot-read-file-pass-the-path-of-the-previous-supergraph-sdl)
- [previous supergraph: …](#previous-supergraph--compose---check-with-a-file-that-is-not-a-supergraph)
- [compose --check: the supergraph has breaking changes](#compose---check-the-supergraph-has-breaking-changes)
- [/readyz answers 503](#readyz-answers-503)
- [second signal: exiting without draining](#second-signal-exiting-without-draining)
- [dev needs the subgraphs option: it composes them and watches their SDL](#dev-needs-the-subgraphs-option-it-composes-them-and-watches-their-sdl)
- [router config: dev.\<key> …](#router-config-devkey-)
- [dev: the \<name> subgraph could not be started](#dev-the-name-subgraph-could-not-be-started)
- [dev: the \<name> subgraph exited with code N before \<url> answered](#dev-the-name-subgraph-exited-with-code-n-before-url-answered)
- [dev: the \<name> subgraph did not answer at \<url> within N ms](#dev-the-name-subgraph-did-not-answer-at-url-within-n-ms)
- [graxia-router dev: the first composition failed, so there is no supergraph to serve](#graxia-router-dev-the-first-composition-failed-so-there-is-no-supergraph-to-serve)
- [graxia-router dev: the last good supergraph keeps serving](#graxia-router-dev-the-last-good-supergraph-keeps-serving)
- [graxia-router dev: recomposition failed: \<message>](#graxia-router-dev-recomposition-failed-message)
- [graxia-router dev: a watcher failed: \<message>. Restart dev to watch again.](#graxia-router-dev-a-watcher-failed-message-restart-dev-to-watch-again)
- [graxia-router dev: the event stream at \<path> is open on \<hostname>](#graxia-router-dev-the-event-stream-at-path-is-open-on-hostname)
- [[\<name>] exited with code N. The router keeps running](#name-exited-with-code-n-the-router-keeps-running)
- [router config: dev.events is \<path>, which is the router endpoint (path)](#router-config-devevents-is-path-which-is-the-router-endpoint-path)
- [dev: cannot watch the files of dev.sdl and dev.watch](#dev-cannot-watch-the-files-of-devsdl-and-devwatch)

By default (core's `maskErrors` is not `false`) a client never sees the three `SUBGRAPH_*` call codes, nor `SUBGRAPH_PLAN_FAILED`, nor an error a subgraph
returned without a code of its own: the error is masked (`Unexpected error.`, `INTERNAL_SERVER_ERROR`, a
`correlationId`) and the original reaches `onUnexpected` as a `SubgraphError` with `code`, `subgraph`,
`status` and `cause` (a planner failure is a `PlanFailedError`, `code: 'SUBGRAPH_PLAN_FAILED'`). Log it there:

```ts
import {
	createRouter,
	PlanFailedError,
	SubgraphError,
} from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	onUnexpected(error, { correlationId }) {
		if (error instanceof SubgraphError)
			console.error(correlationId, error.code, error.subgraph, error.cause);
		else if (error instanceof PlanFailedError)
			console.error(correlationId, error.code, error.cause);
		else console.error(correlationId, error);
	},
});
```

## Responses

### The users subgraph could not be reached at http://… (`SUBGRAPH_UNAVAILABLE`)

The connection failed: nothing listens at the url, the name does not resolve, or the connection was
reset. The message names the url the router called; `cause` on the reported error holds Bun's own error.

- Check that the subgraph is running and that the url is reachable from where the router runs (inside a
  container, `localhost` is the container).
- The url comes from the supergraph. To call another one without composing again, override it:

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	subgraphs: { users: { url: 'http://users.internal:4001/graphql' } },
});
```

### The users subgraph could not be reached in process (`SUBGRAPH_UNAVAILABLE`)

The `fetch` of an [in-process subgraph](./guide/in-process-subgraphs.md) threw, or its promise rejected,
instead of answering a `Response`. A graxia instance never does: the app is a handler of your own, or it
was wrapped by one. The thrown value is the `cause` of the `SubgraphError` that `onUnexpected` receives
on a masked router; on an unmasked one (`maskErrors: false`), catch it in the handler to see it. A handler that fails should answer
a `Response` with a GraphQL `errors` body.

### The users subgraph is unavailable: its endpoint answered 503 (`SUBGRAPH_UNAVAILABLE`)

Something answered 502, 503 or 504 with a body that is not a GraphQL response: usually a proxy or a load
balancer in front of a subgraph that is down or starting. `extensions.status` (and `status` on the
`SubgraphError`) holds the status. Fix the subgraph; the router does not retry.

### The users subgraph did not answer within 30000 ms (`SUBGRAPH_TIMEOUT`)

The call, its body included, took longer than the subgraph's timeout, and the router aborted it. The
default is 30 seconds. Make the subgraph faster, or raise the timeout for all subgraphs or for one:

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	subgraphTimeoutMs: 10_000,
	subgraphs: { reports: { timeoutMs: 60_000 } },
});
```

A mutation that times out may still have run in the subgraph: the router stops waiting, it cannot undo it.

### The users subgraph answered 200 with a body that is not a GraphQL response (`SUBGRAPH_BAD_RESPONSE`)

The body is not JSON, or is JSON that is not a GraphQL response: `data` must be an object or `null`,
`errors` a list of objects with a string `message`, and a body without `data` needs at least one error.
`extensions.status` holds the status.

- A 404 or an HTML page: the url points at the server but not at its GraphQL path. A graxia subgraph
  serves `/graphql` by default.
- A 500 with a text body: the subgraph's server failed before GraphQL ran; read its logs.
- `{"data": 5}`, `{"errors": []}` or `{"errors": ["boom"]}`: the server answers JSON that only looks like
  GraphQL; fix the subgraph.
- A GraphQL body is read whatever its status: a subgraph that answers `401` with `errors` is not a bad
  response, its errors are forwarded.

### The users subgraph answered 200 with a body over maxResponseBytes (10485760 bytes) (`SUBGRAPH_BAD_RESPONSE`)

The router reads a subgraph's response as a stream and stops at `maxResponseBytes` (10 MiB by default):
its `Content-Length` was over the cap, or the body grew past it and was cut. Nothing of the body is
kept or echoed in the error. Either the subgraph returns more than it should (a missing pagination limit,
a runaway field), or the cap is too low for a response that is large by design:

```ts
createRouter({
	supergraph,
	subgraphMaxResponseBytes: 2 * 1024 * 1024, // every subgraph
	subgraphs: { reports: { maxResponseBytes: 50 * 1024 * 1024 } }, // this one
});
```

`maxResponseBytes` and `subgraphMaxResponseBytes` are a whole number of bytes, at least 1; anything else is a `GraxiaConfigError`.

### The users subgraph sent a subscription event over maxResponseBytes (10485760 bytes) (`SUBGRAPH_BAD_RESPONSE`)

A subscription event (`sse`) or message (`ws`) was larger than `maxResponseBytes`, the cap one HTTP response
body has (10 MiB by default), counted in bytes. For `sse` one event is its lines until a blank line, so
the error also comes from a subgraph that never sends the blank line, or a single huge `data:` line. A
`ws` message over the cap says "subscription message" in place of "event". Nothing of it is echoed. Fix
the subgraph so each event stays small (one result per event, a blank line after it), or raise the cap
if the events are large by design:

```ts
createRouter({
	supergraph,
	subgraphs: {
		feed: { subscriptions: 'sse', maxResponseBytes: 50 * 1024 * 1024 },
	},
});
```

### The users subgraph answered 307, a redirect, which the router does not follow (`SUBGRAPH_BAD_RESPONSE`)

The subgraph, or a proxy in front of it, answered a 3xx. The router never follows a redirect: its request
would go to an address the supergraph did not name. Give the final url (often the same with `https:` or
with a trailing slash) at composition or in `subgraphs: { users: { url } }`.

### Unexpected error. for an error the subgraph returned (`INTERNAL_SERVER_ERROR`)

By default the router forwards an error a subgraph returned only when the subgraph gave
it an `extensions.code` other than `INTERNAL_SERVER_ERROR`. An error without a code is masked, and
`onUnexpected` receives a `SubgraphError` with the code `INTERNAL_SERVER_ERROR`, the subgraph's name and
the original error in `cause`.

- An error clients are meant to read: give it a code in the subgraph. In a graxia subgraph:

```ts
import { exposedError } from '@softistx/graxia';

export function orderNotFound(id: string) {
	return exposedError('NOT_FOUND', `Order ${id} not found.`, {
		fix: 'Check the id.',
	});
}
```

- A crash: read it in `onUnexpected`, by the `correlationId` of the response.
- To forward everything as the subgraphs wrote it, see
  [`forwardSubgraphErrors`](./guide/errors.md#forwardsubgrapherrors) and its risk.

### A subgraph error is masked in development, or `queryPlan` is missing after an upgrade

`createRouter` and `graxia-router start` now mask subgraph errors by default, following core's `maskErrors`:
the client reads `Unexpected error.` for a `SUBGRAPH_*` failure and for an error with no code of its own, and
`extensions.queryPlan` is never added. `NODE_ENV` is no longer read for this. `graxia-router dev` is unmasked.

To read the details outside `dev`, unmask the router, and `explain` works again with it (it needs
`maskErrors: false`):

```ts
createRouter({ supergraph, maskErrors: false, explain: true });
```

To forward every subgraph error as the subgraph wrote it, say so too (see
[`forwardSubgraphErrors`](./guide/errors.md#forwardsubgrapherrors) and its risk):

```ts
createRouter({
	supergraph,
	maskErrors: false,
	forwardSubgraphErrors: 'verbatim',
});
```

### An error of a subgraph has lost its extensions

By default a forwarded error keeps its `message`, `path`, `extensions.code` and
`extensions.fix` only: the router cannot know what a subgraph put in the others. Put what the client
needs in the message or the `fix`. `extensions.subgraph` is added on an unmasked router only, so that the
names of your services stay out of public responses.

### Was not able to find any options for \<field>: This shouldn't have happened.

The supergraph gives no subgraph that can resolve the field, so the operation cannot be planned. The
error is the router's `SUBGRAPH_PLAN_FAILED`, and the router answers `data: null` for the whole
response, the fields it could resolve included. A masked router (the default) sends the client
`Unexpected error.` and hands this message to `onUnexpected` as a `PlanFailedError` (its `message`, and
the planner's error in `cause`); read it there, or with `maskErrors: false`. `Failed to create a gateway request. The request must
contain at least one operation.` is the same case, seen from a call to a subgraph.

The supergraph does not match its subgraphs (it was edited by hand, or composed from other schemas than
the ones deployed). Compose it again from the subgraphs' own SDL:

```ts
import {
	composeSupergraph,
	formatCompositionErrors,
} from '@softistx/graxia-federation/compose';

const usersSdl = await Bun.file('users.graphql').text();
const composed = await composeSupergraph([
	{ name: 'users', url: 'http://users.internal/graphql', typeDefs: usersSdl },
]);
if (!composed.ok) throw new Error(formatCompositionErrors(composed.errors));
await Bun.write('supergraph.graphql', composed.supergraphSdl);
```

The message is the planner's own and names the field. A masked router keeps it from the client and
reports it to `onUnexpected`; an unmasked one sends it with `extensions.code: "SUBGRAPH_PLAN_FAILED"`
and a `fix`.

See [errors that null the whole response](./guide/errors.md#errors-that-null-the-whole-response).

### The \<name> subgraph could not be reached \<where>. (`SUBGRAPH_UNAVAILABLE`, on a subscription)

The subgraph was not reachable when the subscription opened: nothing listens at its url, the url is wrong, or a `ws` subgraph does not upgrade the connection. The router does not reconnect or retry: the client resubscribes. Check that the subgraph serves subscriptions over the transport the router uses (`subgraphs: { <name>: { subscriptions: 'sse' | 'ws' } }`, `'sse'` by default; a graxia subgraph serves both) and that its url is the one the router calls. A subgraph that takes longer than its `timeoutMs` to accept the subscription is `SUBGRAPH_TIMEOUT` instead. See [federated subscriptions](./guide/federated-subscriptions.md).

### The \<name> subgraph's socket failed while the subscription was open. (`SUBGRAPH_UNAVAILABLE`)

A network or transport error hit the connection to a `ws` subgraph after it had acknowledged the connection (a reset, a dropped route, a proxy cutting an idle socket). The router does not reconnect, so it ends the client's stream with this error. Resubscribe from the client, ideally after a short delay:

```ts
async function subscribe(
	run: () => AsyncIterable<unknown>,
	onEvent: (event: unknown) => void,
) {
	for (let attempt = 0; ; attempt++) {
		try {
			for await (const event of run()) onEvent(event);
			return; // completed
		} catch {
			await Bun.sleep(Math.min(1000 * 2 ** attempt, 15_000));
		}
	}
}
```

A failure before the acknowledgement reads `could not be reached` instead. See [federated subscriptions](./guide/federated-subscriptions.md).

### The \<name> subgraph closed the subscription before completing it. (`SUBGRAPH_UNAVAILABLE`)

The subscription was open and its stream ended without a `complete` (the connection dropped, the socket closed, the subgraph process stopped). The router ends the client's stream with this error and does not reconnect: the client resubscribes. A `ws` close carries its code in the message (`(code 1006)`). One close is reopened instead: a `ws` socket the subgraph closes with `4403` after acknowledging it has reached its `maxConnectionAgeSeconds`, and the router reopens it with a new token (events published meanwhile are missed). An `sse` stream that reaches its age limit ends with the coded `SUBGRAPH_TOKEN_EXPIRED` event then `complete`, and is reopened the same way (see the entry below). You read `(code 4403)` here only when that reopening was refused or the new socket was closed again within 500 ms: check that the subgraph accepts the router's new tokens (clock, keys, `nonces` cache) and that `maxConnectionAgeSeconds` is not set to a few seconds.

### The subgraph token has expired. (the end of an `sse` subscription)

Not an error the router shows: a signed event stream that reaches its subgraph's `maxConnectionAgeSeconds`
ends with a `next` event carrying the code `SUBGRAPH_TOKEN_EXPIRED`, then `complete`, and the router reopens
it with a new token. You see it only when a stream is reopened and ends again within 500 ms (then
`SUBGRAPH_UNAVAILABLE`, see above), or when you subscribe to the subgraph directly. See
[federated subscriptions](./guide/federated-subscriptions.md).

### The \<name> subscription is more than 1000 results ahead of its client. (`SUBGRAPH_UNAVAILABLE`)

A `ws` subgraph sent results faster than the client reads them, and 1000 are waiting (the bytes they hold are bounded too, see the next entry). The router closes the upstream socket instead of holding more. Read the stream faster, or send fewer events (batch or sample them in the subgraph).

### The \<name> subscription is more than 8388608 bytes ahead of its client. (`SUBGRAPH_UNAVAILABLE`)

The same bound counted in bytes: a `ws` subgraph sent results faster than the client reads them, and the results it has not read yet add up to more than 8 MiB (8388608 bytes). The router closes the upstream socket instead of holding more, and the stream ends with this error. A result larger than the bound that arrives when nothing is waiting is kept: only a client that is already behind is cut. Read the stream faster, or send smaller events (fewer fields, a sample instead of every change).

### The \<name> subgraph refused the connection (code 4401) (`SUBGRAPH_UNAVAILABLE`)

A `ws` subgraph closed the socket with 4401 or 4403 before acknowledging it: its `subgraphAuth` (or `onConnect`) did not accept the router's token. The token travels in the `connection_init` payload, so give the router `keys` that the subgraph trusts (see [router security](./guide/router-security.md)), and use `wss:` urls so the payload is encrypted. Right after enabling `signing.bindSocketOperation`, a subgraph on a `@softistx/graxia-federation` without v3 tokens refuses every socket with 4401: upgrade the subgraphs first ([rollout](./guide/router-security.md#rollout-of-bound-sockets)). Any other close before the acknowledgement reads `closed the connection before accepting it (code N)`.

### signing.bindSocketOperation must be true or false, not … (`GraxiaConfigError`)

`signing.bindSocketOperation` holds another value (`1`, `'yes'`, …) and is refused when the router is created. Use `true` or `false`.

### signing.bindSocketOperation needs signing.version 2 (`GraxiaConfigError`)

A socket token tied to its operation (v3) also covers the upgrade headers, which a v1 token does not, so `signing: { version: 1, bindSocketOperation: true }` is refused when the router is created. Keep `signing.version` at 2, the default, or turn `bindSocketOperation` off.

### subgraphs.\<name>.subscriptions must be 'sse' or 'ws' (`GraxiaConfigError`)

The `subscriptions` option of a subgraph entry holds another value (`'polling'`, `true`, …) and is refused when the router is created. Use `'sse'` (the default) or `'ws'`.

### subgraphs.\<name>.subscriptions is 'ws', but \<name> is an app of this process (`GraxiaConfigError`)

A subgraph served from an app of the router's process has no socket: it is reached through its `fetch`, over server-sent events. Remove `subscriptions: 'ws'`, or give the subgraph a `url` so that it is reached over the network.

### Subscriptions are served over server-sent events (send "Accept: text/event-stream") or WebSocket (graphql-transport-ws). (`SUBSCRIPTION_NOT_SUPPORTED`)

A subscription reached the router as a plain JSON `POST`, through `router.execute` or through the test
client. The refusal is the engine's own, made before any subgraph is asked, and the router words its
`fix` for the router (`The router serves subscriptions over its own transports, not over a plain POST:
send the subscription to the router with "Accept: text/event-stream", or over a graphql-transport-ws
WebSocket. …`; it names only the transports the router has on). Follow it: send the subscription with
`Accept: text/event-stream` or over a `graphql-transport-ws` WebSocket, and the router forwards it, see
[federated subscriptions](./guide/federated-subscriptions.md). To word it yourself, give
`subscriptions: { refusalFix }` to `createRouter`.

### The subscription operation is not supported by the schema (`GRAPHQL_VALIDATION_FAILED`)

A client sent a subscription and no subgraph of the supergraph defines a `Subscription` type: the
router's schema has none, so validation refuses the operation before any subgraph is called. Check that
the subgraph that owns the subscription is in the supergraph and compose again.

### A subgraph does not receive a header of the client

Not an error message: the subgraph reads no `authorization`, no `cookie`, or its `set-cookie` never
reaches the browser. Nothing crosses the router unless [`propagate`](./guide/router-security.md) names it:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const supergraph: string;

const router = createRouter({
	supergraph,
	propagate: {
		headers: ['authorization'],
		perSubgraph: {
			accounts: { headers: ['cookie'], responseHeaders: ['set-cookie'] },
		},
	},
});
```

When the header is named and still missing: the client named it in its `connection` header (it is then
hop-by-hop for that request), a plugin's `onSubgraphRequest` removed it, or the operation was run with
`router.execute()`, which has no HTTP request to take headers from. An `x-request-id` a subgraph receives
is the router's own, never the client's.

### A subgraph refuses the router: SUBGRAPH_TOKEN_REQUIRED or SUBGRAPH_TOKEN_INVALID

The subgraph uses `subgraphAuth` and answered `401`. At start, `router.ready` rejects with
`The router could not read the SDL of the users subgraph: …`; later, the fields of that subgraph are
`null` with the subgraph's error.

- `SUBGRAPH_TOKEN_REQUIRED`: the router has no `keys`, so it signs nothing. Give it the key.
- `SUBGRAPH_TOKEN_INVALID`: the router signs with a key the subgraph does not accept (another secret, or
  a `kid` it no longer has: see [rotating the key](./guide/router-security.md#rotate-the-key)); the `name`
  given to `subgraphAuth` is not the subgraph's name at the router; `signing.ttlSeconds` is above the
  subgraph's `maxTtlSeconds`; or the two clocks differ by more than the subgraph's `skewSeconds` plus the
  token's life.

A subgraph with `nonces` accepts the router's calls: each token carries its own nonce, retries included.

### A deferred part arrives with the rest

A query with `@defer` answers in one payload, or its deferred part comes at once after the first. The
router defers across subgraph fetches, not inside one: fields owned by the subgraph that answers the root
field come in the same answer, so deferring them gains nothing. Defer a fragment on an entity whose
fields another subgraph owns (`author { id ... @defer { name } }`), and ask with
`Accept: multipart/mixed` or `text/event-stream`. An `Accept` with neither format gets
`INCREMENTAL_NOT_SUPPORTED` from core, before any subgraph is called.

### `@stream` on a root field answers `STREAM_ON_ROOT_FIELD_NOT_SUPPORTED`

`{ products @stream(initialCount: 1) { id } }` is refused by the router before any subgraph is called, with a 200 (a 400 under
`Accept: application/graphql-response+json`, as for any answer with no `data`).
Put `@stream` on a list below the root field, or read the root list whole.

Only a `@stream` that is active in the selected operation is refused: `@stream(if: false)`, an `if: $s` whose
variable is `false` (given, or by its default), a field behind a `@skip(if: true)` / `@include(if: false)`, and a
stream in an operation `operationName` does not select all answer normally. A root field reached through an
inline or named fragment on the root counts as a root field.

### A `@defer` on a value type arrives in the first payload

`... @defer { body }` on a type without `@key` (a value type), inline or through a named fragment, is
not deferred: the router cannot fetch its fields later without a key, so it removes the `@defer` and
sends them with the rest, with their real values. Defer fields of an entity (`author { id ... @defer {
name } }`) or of a root type to see a deferred payload.

## `createRouter`

### createRouter needs the supergraph option (the supergraph SDL, as a string) or the subgraphs option (the subgraphs to compose at start, by name)

Neither was given, or `subgraphs` is empty and there is no `supergraph`. Pass the supergraph SDL, or the
subgraphs the router composes itself:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const users: { fetch(request: Request): Promise<Response> };

const fromSdl = createRouter({
	supergraph: await Bun.file('supergraph.graphql').text(),
});
const composed = createRouter({
	subgraphs: { users, reviews: { url: 'http://localhost:4002/graphql' } },
});
```

### createRouter needs the supergraph option: the supergraph SDL, as a string

`supergraph` is empty, or not a string. It takes the SDL itself, not a path: read the file first
(`await Bun.file('supergraph.graphql').text()`).

### The supergraph option is not valid GraphQL SDL: …

The text does not parse; the message ends with graphql's syntax error. A common cause is passing a file
path or a url instead of the SDL.

### The supergraph option is not a supergraph: it has no join\_\_Graph enum naming the subgraphs

The SDL is the schema of one subgraph, or an API schema. The router needs the composed supergraph, with
its `join__*` directives:

```ts
import { composeSupergraph } from '@softistx/graxia-federation/compose';
import { createRouter } from '@softistx/graxia-router';

const composed = await composeSupergraph([
	{
		name: 'users',
		url: 'http://localhost:4001/graphql',
		file: 'users.graphql',
	},
	{
		name: 'reviews',
		url: 'http://localhost:4002/graphql',
		file: 'reviews.graphql',
	},
]);
if (!composed.ok) throw new Error(composed.errors[0]?.message);
const router = createRouter({ supergraph: composed.supergraphSdl });
```

### The supergraph names no subgraph for USERS: its @join\_\_graph has no name

A value of the `join__Graph` enum has a `@join__graph` directive without a `name`, or two values carry
the same one (`The supergraph has two subgraphs named "users".`). Composition never produces either: the
supergraph was edited by hand or cut. Compose it again.

### The supergraph cannot be served: …

The SDL parses and names its subgraphs, but the schema cannot be built from it; the message ends with the
reason. Compose it again from the subgraphs rather than editing it by hand.

### The users subgraph has no usable url (""): the router calls subgraphs over http or https

The supergraph was composed without a url for this subgraph, or with one that is not `http:` or `https:`.
Give the url at composition, or in `subgraphs: { users: { url } }`.

The same error ends with `a url must not carry a user name or a password` for a url such as
`http://user:secret@users/graphql`: the router sends no credentials taken from a url, and the message
quotes the url without them. To authenticate the router to a subgraph, sign its calls with
[`keys`](./guide/in-process-subgraphs.md#signed-calls-keys).

When the router composes at start, the same error means a `subgraphs` entry is neither an app nor a
`{ url }`: `subgraphs: { users: {} }`, or a `url` that is `undefined` because its environment variable is
not set.

### The subgraphs option names "billing", which the supergraph does not have

A key of `subgraphs` is not the name of a subgraph; the message lists the names. They are the `name`s
given at composition, case included.

### subgraphs.users must be an app (an object with a fetch function), { app } or { url }

The entry is something else: a url as a bare string, `null`, or `{ app }` whose `app` has no `fetch`
function (an options object, a schema, a promise of an instance not awaited). Pass the instance
`createGraxia` returned, or `{ url: 'http://…' }` for a subgraph called over HTTP.

### subgraphs.users.path must start with "/", like the path option of the app; got "graphql"

`path` is the path of the app's GraphQL endpoint, the value of its own `path` option: `/graphql` by
default, `/api/graphql` and the like otherwise. It is a path, not a url.

### The keys option of createRouter must be a subgraph key, { kid, secret }, or a key set, { current, previous? }

`keys` is a string or another value. Pass the key the subgraphs accept in `subgraphAuth`:
`keys: { kid: '2026-11', secret }`, or `keys: { current, previous }`.

### The secret of the subgraph key "2026-11" must be at least 32 bytes; generate one with crypto.getRandomValues(new Uint8Array(32))

`createRouter` threw: the key in `keys` (of a key set, `current`) cannot sign. The secret is shorter than
32 bytes, often because its environment variable is unset or cut. The other form of the message is
`A subgraph key needs a "kid": one line of 1 to 128 characters, such as "2026-11".`, for a `kid` that is
empty or missing. Read the secret once, and refuse to start without it:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const supergraph: string;

const secret = process.env['SUBGRAPH_SECRET'];
if (!secret) throw new Error('SUBGRAPH_SECRET is not set.');

const router = createRouter({ supergraph, keys: { kid: '2026-11', secret } });
```

### The signing option of createRouter needs the keys option: without a key no call is signed

`signing` sets how the router signs, and there is no `keys` to sign with. Add `keys`, or remove `signing`.
The other form is `The signing option of createRouter must be an object, such as { ttlSeconds: 30 }.`, for
a number or a string passed as `signing`.

### signing.version must be 1 or 2, not 3.

`signing.version` is the token version the router signs: `2` (default) covers the headers of each call,
`1` the body only, for subgraphs not upgraded yet. Anything else (`3`, `'2'`) is a `GraxiaConfigError`. A v2
token cannot cover more than 32 headers: a call that sends more fails with `"coverHeaders" names 33
headers; a token covers at most 32.`: since the count is checked at start, this now shows as
[`createRouter` throwing](#the-calls-to-a-subgraph-would-be-signed-over-33-headers-a-v2-token-covers-at-most-32).

### signing.ttlSeconds must be a positive number of seconds, such as 30

`ttlSeconds` is `0`, negative, `NaN`, `Infinity` or not a number (a value read from the environment is a
string: convert it). It is the life of each token in seconds; keep it at or under the `maxTtlSeconds` of
the subgraphs (300 by default), or they refuse the token.

### signing.skipHeaders must be an array of header names, such as ['x-request-id'].

`signing.skipHeaders` is a string, an object or another value. It is the list of headers a v2 token leaves
out (see [router security](./guide/router-security.md#signed-calls-keys-and-signing)):

```ts
signing: { skipHeaders: ['x-forwarded-for'] },
```

### signing.skipHeaders holds "x tenant", which is not a header name.

An entry is not a string, is empty, or has a character a header name cannot have (a space, a colon, a slash).
There is no wildcard: name each header.

### signing.skipHeaders names 33 headers; at most 32.

The list is longer than a token can cover. It is meant for the few headers a proxy changes, not for all of
them: shorten it.

### The calls to a subgraph would be signed over 33 headers; a v2 token covers at most 32.

`createRouter` counts the headers each call sends (the propagated names plus `content-type`, `accept`,
`x-request-id` and `traceparent`, minus `signing.skipHeaders`) and a count over 32 is a `GraxiaConfigError`
at start, naming the subgraph when only its own `perSubgraph` list is too long. Propagate fewer headers, add
some to `skipHeaders`, or sign v1 meanwhile:

```ts
signing: { skipHeaders: ['x-forwarded-for', 'x-forwarded-proto'] }, // or { version: 1 }
```

### The header "x-…" is over 128 characters, which a v2 token cannot cover.

A propagated header name longer than 128 characters cannot be signed. Add it to `signing.skipHeaders`, stop
propagating it, or set `signing.version` to 1.

### Every call is refused after upgrading the router, behind a proxy

Every call answers `SUBGRAPH_TOKEN_INVALID` after the router moved to v2 (the default), while v1 worked. A
proxy between the router and the subgraph rewrites or adds a header (`x-forwarded-for`, `via`): the subgraph
sees other values than the ones the token covers. Add the header to `signing.skipHeaders`, or keep
`signing: { version: 1 }` during the rollout (subgraphs first, routers next, then `signedHeaders` on the
subgraphs: see [the rollout](./guide/router-security.md#rollout-of-signed-headers)).

### The propagate option of createRouter must be { headers?, responseHeaders?, perSubgraph? }, each list an array of header names

`propagate` is an array, a string or `null`, `perSubgraph` is not an object, or one of its entries is not
`{ headers?, responseHeaders? }`. Two related messages name the list:

- `propagate.headers must be an array of header names, such as ['authorization'].`: the list is a bare
  string or another value.
- `propagate.headers holds "x tenant", which is not a header name.`: an entry is not a string, is empty,
  or has a character a header name cannot have (a space, a colon, a slash). There is no wildcard: name each
  header.

```ts
import { createRouter } from '@softistx/graxia-router';

declare const supergraph: string;

const router = createRouter({
	supergraph,
	propagate: {
		headers: ['authorization'],
		responseHeaders: ['x-ratelimit-remaining'],
	},
});
```

### propagate.headers cannot forward "connection": it is a hop-by-hop header, which belongs to one connection

A list of request headers (`propagate.headers` or `propagate.perSubgraph.<name>.headers`) names a header
the router never forwards. The end of the message says why:

| Named                                                                                                                                                  | The message ends with                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `proxy-connection`, `te`, `trailer`, `transfer-encoding`, `upgrade`, `expect` | `it is a hop-by-hop header, which belongs to one connection.` |
| `host`, `content-length`, `content-type`, `content-encoding`, `accept`                                                                                 | `the router sets it itself on each call.`                     |
| `x-request-id`                                                                                                                                         | `the router sends its own request id to the subgraphs.`       |
| `x-graxia-subgraph-token`                                                                                                                              | `the router signs its calls itself (the keys option).`        |

Remove the name. To give subgraphs a value of your own on each call, set it in a
[router plugin](./guide/router-plugins.md#onsubgraphrequest) under another header name.

### propagate.responseHeaders cannot send back "content-length": the router sets it itself on its response

A list of response headers (`propagate.responseHeaders` or `propagate.perSubgraph.<name>.responseHeaders`)
names a header the router never takes from a subgraph: `content-length`, `content-type` and
`content-encoding` describe the router's own response body; `x-request-id` (`the router answers with its
own request id.`) is the router's; and the hop-by-hop headers (`it is a hop-by-hop header, which belongs
to one connection.`) belong to the connection between the router and the subgraph. A header the subgraph
names in its own `Connection` response header is not sent back either, even when listed. Remove the name.

### propagate.perSubgraph names "billing", which the supergraph does not have. Its subgraphs are: users, products.

A key of `propagate.perSubgraph` is not the name of a subgraph; the message lists the names, case
included. With `supergraph`, `createRouter` throws it; when the router composes its subgraphs,
`router.ready` rejects with it.

### subgraphs.users has both app and url: an app is called in this process and gives its own SDL

An entry is one or the other: an app (`users`, or `{ app, path?, serverContext?, timeoutMs? }`), called
through its `fetch`, or `{ url, sdl?, timeoutMs? }`, called over HTTP. The same message names `sdl` for
`{ app, sdl }`. Remove the field that does not belong.

### The router has not started yet: await router.ready before using router.schema

A router created without a `supergraph` string composes or reads it in the background. `schema`, `limits`,
`trustedDocuments`, `websocket`, `serve`, `upgrade` and `isUpgrade` need the result and cannot wait for it;
`fetch` and `execute` can. Await `ready` first:

```ts
import { createRouter } from '@softistx/graxia-router';

declare const users: { fetch(request: Request): Promise<Response> };

const router = createRouter({ subgraphs: { users } });
await router.ready;
router.serve({ port: 4000 });
```

### planCache must be false or an object (`GraxiaConfigError`)

`planCache` was given something else (`true`, a number, a string). Leave it out for the default cache,
pass `false` to turn it off, or an object:

```ts
createRouter({ supergraph, planCache: { max: 1000, ttlMs: 600_000 } });
```

### planCache.max must be a whole number of at least 1 (`GraxiaConfigError`)

`max` was `0`, negative, fractional or not a number; the message names the option and the value
(`planCache.max must be a whole number of at least 1; got 0.`). Use a whole number of at least 1, such as the
default `500`.

### planCache.ttlMs must be a whole number of at least 1 (`GraxiaConfigError`)

`ttlMs`, the life of a plan in milliseconds, was `0`, negative, fractional or not a number. Pass a whole
number of milliseconds, such as `600_000` for ten minutes (default `3_600_000`).

### planCache.warmup.top must be a whole number of at least 1 (`GraxiaConfigError`)

`warmup.top`, how many hot documents are planned again, was not a whole number of at least 1. Use `20`, or
`warmup: false` to turn the warm-up off.

### planCache.warmup.budgetMs must be a whole number of at least 1 (`GraxiaConfigError`)

`warmup.budgetMs`, the most a swap waits for the warm-up, was not a whole number of milliseconds of at least 1. Use `2000`, or
`warmup: false`; there is no way to make a swap wait without a bound.

### planCache.store must be a KeyValueCache (`GraxiaConfigError`)

`store` lacks one of `get`, `set` and `delete`: the router checks all three. Pass a core `KeyValueCache`
such as `redisCache` from `@softistx/graxia-redis`; see the
Redis recipe (`node_modules/@softistx/graxia-redis/docs/guide/redis.md#plan-cache-for-the-router`).

### planCache.keyPrefix must be a non-empty string (`GraxiaConfigError`)

`keyPrefix`, the start of every key written to the store, was empty or not a string. Leave it out for
`graxia:plan:`, or give each family of routers that shares a store its own, such as `'billing:plan:'`.

### router.explain: the document is not valid GraphQL (`GraxiaConfigError`)

The text does not parse: `router.explain: the document is not valid GraphQL: <parser message>`, with the
parser's message and position, or it is longer than core's `maxTokens` allows. Fix the text, or pass a parsed
`DocumentNode` in `document`.

### router.explain: the document is not valid against the supergraph (`GraxiaConfigError`)

The document parses but does not validate against the supergraph's public schema; the message ends with the
first validation error. Fix the document, or explain it against the router that serves the field. `router.explain` rejects, where a request answers
`GRAPHQL_VALIDATION_FAILED`.

### router.explain: the document has several operations or none (`GraxiaConfigError`)

Pass the name of the operation: `router.explain({ document, operationName: 'Reviews' })`.

### router.explain: the document has no operation named (`GraxiaConfigError`)

`router.explain: the document has no operation named "Reviews".`: the `operationName` is not one the document
holds. Check its spelling against the `query Reviews { … }` of the document.

### router.explain: a subscription has no plan to explain (`GraxiaConfigError`)

A subscription is forwarded to one subgraph and has no steps. Explain the query that reads the same data.

## Supergraph from a file or a url

### supergraph must be the SDL as a string, { file } or { url }: exactly one of file and url.

Also, each a variant of the same refusal:

- `supergraph.file must be the path of the SDL file`
- `supergraph.url must be an absolute http or https url`
- `supergraph.watch.debounceMs`, `supergraph.pollMs` or `reload.drainMs` must be a whole number of milliseconds (for example
  `supergraph.pollMs must be a whole number of milliseconds from 0 to 2147483647; got 1.5.`; the minimum is 0 for all three)
- `supergraph.headers must be an object of header names and string values`
- `supergraph.maxBytes must be a whole number of bytes from 1` and `supergraph.allowInsecure must be true or false`

The option has a shape or a value the router cannot use. Give one source:

```ts
import { createRouter } from '@softistx/graxia-router';

createRouter({
	supergraph: { file: 'supergraph.graphql', watch: { debounceMs: 200 } },
});
createRouter({
	supergraph: { url: 'https://registry.example.com/sdl', pollMs: 30_000 },
});
```

### supergraph.url must be an http or https url; got "file:".

A `GraxiaConfigError` at `createRouter` (or in the config check): the url parses, but its scheme is not `http:` or `https:` (`file:`, `ftp:`, `data:`). The registry is fetched with `fetch` and polled, so only an http(s) endpoint is accepted. The message ends with the scheme it found. Give a registry url, or read a local file with `supergraph: { file }`:

```ts
createRouter({ supergraph: { url: 'https://registry.example.com/sdl' } });
createRouter({ supergraph: { file: 'supergraph.graphql' } });
```

### supergraph.url is plain http on "registry.example.com": the supergraph decides where signed calls go, so it is read over https.

A `GraxiaConfigError` at `createRouter`, or the same text naming `the supergraph url "…"` when a redirect leads to plain http. The hop is refused before it is requested, so no header is sent to it. A `supergraph.url` on `http:` is accepted only for `localhost`, `127.0.0.1` and `::1`. Use https, or opt in for a network you trust:

```ts
createRouter({ supergraph: { url: 'https://registry.example.com/sdl' } });
createRouter({
	supergraph: { url: 'http://registry.internal/sdl', allowInsecure: true },
});
```

### The router could not read the supergraph url "…": the body is over supergraph.maxBytes (10485760 bytes)

The url answered a `Content-Length`, or a stream, longer than `maxBytes` (10 MiB by default). The read is cancelled; at start `router.ready` rejects with it, later the router keeps serving its current supergraph and reports it once to `onUnexpected`. Check that the url answers the SDL (and not a page or a download), or raise the cap:

```ts
createRouter({
	supergraph: {
		url: 'https://registry.example.com/sdl',
		maxBytes: 50 * 1024 * 1024,
	},
});
```

### The router could not read the supergraph url "…": it redirected more than 5 times

The url answered a chain of more than five redirects (or a loop). The router follows redirects by hand, checking each hop against the https rule before requesting it, and sends the `headers` option only to the origin it was given. Put the final url in `supergraph.url`. At start `router.ready` rejects with it; later the router keeps serving its current supergraph and reports it once to `onUnexpected`.

### The router could not read the supergraph url "…": it redirected to X, which is not a url

The url answered a redirect whose `Location` cannot be read as a url (relative to the url it came from). The router follows redirects by hand and refuses the hop. Fix what the registry answers, or put the final url in `supergraph.url`. At start `router.ready` rejects with it; later the router keeps serving its current supergraph and reports it once to `onUnexpected`.

### The router could not read the supergraph url "…": it redirected to X, which is not http or https

The `Location` is a url of another scheme (`file:`, `ftp:`, `data:`…), which the router never follows: only `http:` and `https:` are read, and plain `http:` needs `allowInsecure: true`. Make the registry redirect to an `https:` url, or put the final url in `supergraph.url`. Same effect as above on `router.ready` and on a reload.

### The router could not read the supergraph file or url

Also `… is empty`, `… it answered 503`, `… answered an empty body`. The path is wrong, the process cannot
read it, the file is empty (a deploy that truncates then writes), or the registry answered an error or
nothing. At start `router.ready` rejects with it; later the router keeps serving its current supergraph and
reports it once to `onUnexpected`. Write the file in one step (write beside it, then rename), and check the
url and `headers`.

### This router has no file or url to read again

`router.reload()` was called on a router whose `supergraph` is an SDL string, or that composes its
subgraphs. Only `{ file }` and `{ url }` can be read again; create a new router for another SDL.

### The router was disposed while it reloaded

`router.reload()` was running when `dispose()` was called. Nothing is served by the router any more;
create a new one.

### The router could not stop what was built on it

`onUnexpected` (or `console.error` outside production, when it is unset) received this message with the
error of a teardown, such as the one of a `routerMcp`, that was added after `dispose()` had run. It ran at
once and failed, and nobody could be handed the error, since `dispose()` had returned. Find why the
teardown failed; the router is already disposed, so create the thing built on it against a live router.

### A reload reports could not reload its supergraph

`onUnexpected` received the failure of a reload nobody awaited (the watcher or the poll): the cause is
the error itself (an unreadable source, an SDL that is not a supergraph, a composition the router cannot
build, an `onSupergraph` hook that threw). The previous supergraph keeps serving. Fix the source; the
next change or poll tries again, and the same message is reported once.

### The router was disposed before it composed its subgraphs: create it again.

`router.ready` rejected, and `schema`, `serve` and the other members that need the supergraph throw the
same `GraxiaConfigError`: `dispose()` was called while a router created without `supergraph` was still
reading the SDL of its subgraphs. `dispose()` does not wait for those reads: it aborts them. Nothing is
reported to `onUnexpected`, `fetch` answers the `503` `SHUTTING_DOWN` of a disposed instance, and
`router.execute` rejects with a `GraxiaExecuteError`, `Server is shutting down.`, that carries it. Await
`router.ready` before disposing when the router must have started, and create a new router to serve again.

### The subgraphs do not compose (1 error).

`router.ready` rejected: the SDLs were read, and composition refused them. The message goes on with one
block per error (the subgraph, the composer's code, its message and a `Fix:` line), as
`formatCompositionErrors` (`node_modules/@softistx/graxia-federation/docs/guide/composition.md`) prints them; the errors
themselves are the `cause`. Fix the subgraph schemas the blocks name. The router serves nothing until it
is created again: `fetch` answers a `500`.

### composeSupergraph needs the optional peer "@theguild/federation-composition", which is not installed. Run: bun add @theguild/federation-composition

`router.ready` rejected: a router created without `supergraph` composes one, and the composer is an
optional peer that is not installed. Install it beside the router:

```sh
bun add @theguild/federation-composition
```

A router that is given its `supergraph` does not need it.

### The router could not read the SDL of the users subgraph: …

`router.ready` rejected: to compose, the router asked the subgraph `{ _service { sdl } }` and got no SDL.
The message continues with the reason:

- `The users subgraph could not be reached at http://…` or `did not answer within … ms`: it is not
  running yet, or its url is wrong. Start it before the router, or give its `sdl` in the entry so it is not
  asked.
- `it answered "…" (SUBGRAPH_TOKEN_REQUIRED)` or `(SUBGRAPH_TOKEN_INVALID)`: the subgraph uses
  `subgraphAuth`. Set [`keys`](./guide/in-process-subgraphs.md#signed-calls-keys) in `createRouter` to a key
  it accepts, and check that the entry's name is the `name` given to `subgraphAuth`.
- `it answered "…" (GRAPHQL_VALIDATION_FAILED)` or `its answer has no _service.sdl.`: it is not a
  federation subgraph. Build its schema with `createSubgraphSchema`. For an in-process app on another path
  than `/graphql`, set `path` in the entry: a `404` is not a GraphQL answer.

### subgraphTimeoutMs must be a whole number of milliseconds from 1 to 2147483647; got 0

`subgraphTimeoutMs` and `subgraphs.<name>.timeoutMs` take a whole number of milliseconds, from 1 to
2 147 483 647 (`MAX_SUBGRAPH_TIMEOUT_MS`, the longest delay a timer holds). A fraction, `Infinity` and
`0` are refused: there is no way to turn the timeout off; give a large one to a subgraph that is slow by
design.

A string is refused too, and the message shows it in quotes (`got "30"`): that is a value read from an
environment variable and passed as it is. Convert it:

```ts
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const router = createRouter({
	supergraph,
	// Not `process.env['SUBGRAPH_TIMEOUT_MS']`: an environment variable is a string.
	subgraphTimeoutMs: Number(process.env['SUBGRAPH_TIMEOUT_MS'] ?? 30_000),
});
```

### forwardSubgraphErrors must be 'coded' or 'verbatim'; got "all"

The option takes one of the two values, or is left out (`'coded'`, or `'verbatim'` when
`maskErrors` is `false`). See [errors and masking](./guide/errors.md#forwardsubgrapherrors).

### graxia: plugin "auth" needs context.user, which nothing provides

A type error on `plugins`, at compile time: a plugin declared a required context
(`definePlugin<{ user: User }>()`) that neither the host context, the `context` factory nor an earlier
plugin provides. `createRouter` runs the checks of `createGraxia`. Provide the key, in one of three ways:

```ts
import { definePlugin } from '@softistx/graxia';
import { createRouter } from '@softistx/graxia-router';

const supergraph = await Bun.file('supergraph.graphql').text();

const needsUser = definePlugin<{ user: string }>()({ name: 'needs-user' });
const auth = definePlugin({
	name: 'auth',
	onContext: () => ({ user: 'ada' }),
});

// from the context factory
createRouter({
	supergraph,
	context: () => ({ user: 'ada' }),
	plugins: [needsUser],
});
// from an earlier plugin
createRouter({ supergraph, plugins: [auth, needsUser] });
// from the host, typed with the curried form
createRouter<{ user: string }>()({ supergraph, plugins: [needsUser] });
```

See core's troubleshooting (`node_modules/@softistx/graxia/docs/troubleshooting.md`) for the other messages of the check.

## Router plugins

### Plugin "registry" failed during setup: its onSupergraph hook threw: …

`router.ready` rejected with a `GraxiaPluginError`, and every request answers a 500: the
[`onSupergraph`](./guide/router-plugins.md#onsupergraph) hook of the named plugin threw, or its promise
rejected. The router runs the hook before it serves a supergraph and does not serve one a plugin refused.
What the hook threw follows the last colon, and is the `cause` of the error's `cause`.

The message says `during setup` because the router runs the hook where core runs a plugin's `setup`. A
`setup` that throws gives `Plugin "registry" failed during setup: …` without the `onSupergraph` part.

Fix what the hook does, or catch in the hook what must not stop the router:

```ts
import { defineRouterPlugin } from '@softistx/graxia-router';

declare function publish(id: string, sdl: string): Promise<void>;

export const registry = defineRouterPlugin({
	name: 'registry',
	async onSupergraph({ id, sdl }) {
		try {
			await publish(id, sdl);
		} catch (error) {
			// The registry being down does not stop the router.
			console.warn('supergraph not published', error);
		}
	},
});
```

### Plugin "slow" onPlan must be synchronous: it returned a promise

The whole message: `Plugin "slow" onPlan must be synchronous: it returned a promise. Planning does not
wait for a hook; do the asynchronous work in onSubgraphRequest.` It is a `GraxiaConfigError` thrown where
the step is planned, so the fields of the step are `null`, the client reads `Unexpected error.` and
`onUnexpected` receives the error.

[`onPlan`](./guide/router-plugins.md#onplan) of the named plugin is `async`, or returns a promise. The
types refuse it; a plugin written in JavaScript, or cast, reaches the run-time check. Keep `onPlan`
synchronous and move what waits to `onSubgraphRequest`, which is awaited before each call:

```ts
import { createStateKey } from '@softistx/graxia';
import { defineRouterPlugin } from '@softistx/graxia-router';

declare function budgetFor(subgraph: string): Promise<number>;

const stepsKey = createStateKey<number>('plan-steps');

export const budget = defineRouterPlugin({
	name: 'budget',
	onPlan({ state }) {
		state.set(stepsKey, (state.get(stepsKey) ?? 0) + 1);
	},
	async onSubgraphRequest({ subgraph, state }) {
		const allowed = await budgetFor(subgraph);
		if ((state.get(stepsKey) ?? 0) > allowed)
			console.warn(`${subgraph}: more plan steps than its budget`);
	},
});
```

### A subgraph call was made without the context of its operation, so the router cannot forward its headers or run its plugins

The whole message adds: `A plugin that replaces the execute function must pass on the contextValue it was
given.` It is a `GraxiaConfigError` thrown when a subgraph is about to be called, so the fields that
needed the call are `null`, the client reads `Unexpected error.` and `onUnexpected` receives the error.

Every router finds the operation's [state](./guide/router-plugins.md#per-request-state) through the context
of the execution: its own built-ins need it for each call (the request id and the
[forwarded headers](./guide/router-security.md)), and so do the plugins that hook `onSubgraphRequest`,
`onSubgraphResponse` or `onSubgraphError`.
Another plugin (a graxia plugin with `setExecuteFn`, or an Envelop plugin) ran the operation with a
context object of its own, so the state is not there.

Pass the arguments on, and change the context in `onContext` instead:

```ts
import { definePlugin } from '@softistx/graxia';

export const timed = definePlugin({
	name: 'timed',
	// Adds to the context without replacing it.
	onContext: () => ({ startedAt: performance.now() }),
	onExecute({ executeFn, setExecuteFn }) {
		// `args` goes through as it came, `contextValue` included.
		setExecuteFn((args) => executeFn(args));
	},
});
```

## The router config and the CLI

The messages of [`graxia-router`](./guide/cli.md) and its [config file](./guide/config.md). A config the
router refuses, whether its schema or `createRouter` says so, exits 2; a supergraph that does not compose
or load exits 1.

### router config: subgraphs.products.url must be an absolute http(s) URL with no credentials, such as https://products.internal/graphql (`GraxiaConfigError`)

A subgraph's `url` is not an absolute `http:` or `https:` URL, or carries a user name or password. The path
before the message is where the value is in the file. Write the full URL; send credentials in `keys`
or `propagate`, not in the URL:

```ts
import { defineRouterConfig } from '@softistx/graxia-router';

export default defineRouterConfig({
	subgraphs: { products: { url: 'https://products.internal/graphql' } },
});
```

The same shape of message, `<path> must be <what>, such as <example>; got <value>.`, names a number
that is out of range (`server.port`, `planCache.max`), a string that is too short (`keys.secret` is 32
bytes or more) or a wrong type, for any key.

### router config: \<key> has no key "\<name>". Did you mean "\<other>"? (`GraxiaConfigError`)

The config holds a key the router does not know: a typo, an option of another package, or `schema` or
`internalPlugins`, which a file cannot hold. The message lists the keys that exist at that level and the
closest one. Rename the key, or move the option where it belongs.

### router config: needs a supergraph (the SDL, { file } or { url }) or subgraphs (`GraxiaConfigError`)

The config has neither `supergraph` nor `subgraphs`. Give one:

```ts
import { defineRouterConfig } from '@softistx/graxia-router';

export default defineRouterConfig({
	supergraph: { file: 'supergraph.graphql' },
});
```

### router config: signing needs keys (`GraxiaConfigError`)

`signing` sets the life of the router's tokens, and there are none without a key. Add
`keys: { kid, secret }`, or remove `signing`.

### router config: no graxia-router.config.ts, graxia-router.config.js, graxia-router.config.mjs in \<dir>

`graxia-router` found no config in the working directory. Create `graxia-router.config.ts` with
`export default defineRouterConfig({ ... })`, run the command from the directory that holds it, or pass
`--config <path>`. A path that does not exist gives `router config: the file <path> does not exist`.

### router config: the file \<path> does not exist

`--config` names a file that is not there (the path is resolved from the working directory). Fix the path,
or create the file; without `--config` the router looks for `graxia-router.config.ts`, `.js` or `.mjs`.

### router config: \<file> has no default export / could not be imported

The file loads, but exports nothing as `default`, or throws while it is imported (the message gives
the reason). Write `export default defineRouterConfig({ ... })`, and keep top-level code that can
throw (a missing environment variable) out of the file or guard it.

### health.livePath must be a path that starts with "/" (`GraxiaConfigError`)

Full message: `health.livePath must be a path that starts with "/", such as /healthz; got "live".` (the same for
`health.readyPath`). Write the path with its leading slash: `health: { livePath: '/live' }`.

### health must be true, false or an object (`GraxiaConfigError`)

`health` is a string, a number or another type. Use `true`, `false` or
`{ livePath: '/healthz', readyPath: '/readyz' }`.

### health.livePath and health.readyPath must differ (`GraxiaConfigError`)

Both probes would answer at one path. This is checked by `createRouter`, so the schema accepts the file and
`check` and `start` exit 2. Give each its own path.

### health.drainDelayMs must be a whole number of milliseconds from 0 to 60000 (`GraxiaConfigError`)

`drainDelayMs` is how long a disposing router keeps listening while `/readyz` answers `503`. Use a whole
number of milliseconds, such as `1000` (the default), or `0` to close the listener at once.

### serve.routes: "\<route>" must be a path that starts with "/" (`GraxiaConfigError`)

Full message: `serve.routes: "mcp" must be a path that starts with "/", such as "/mcp".` A key of `router.serve({ routes })` is a
path, so it starts with a slash. Write `routes: { '/mcp': handler }`.

### serve.routes: "\<route>" is a path of the router (it covers "\<path>") (`GraxiaConfigError`)

Full message: `serve.routes: "/graphql" is a path of the router (it covers "/graphql"). Mount the route on another path, such as "/mcp"; …`
`router.serve` throws it before the server listens. Bun runs a route that matches before the router's `fetch`, so a
route on the router's own paths would take its requests away. The router's paths are its GraphQL `path` (`/graphql` by
default, none when `path: false`) and, with `health` on, `livePath` and `readyPath` (`/healthz` and `/readyz`). A
route covers one of them when it is that path, a final wildcard such as `/*` or `/:name` that matches it. Other routes
are fine: `/mcp`, `/mcp/:id`, `/graphql/*` (it does not match `/graphql` itself), or `/healthz` while `health` is off.

```ts
router.serve({
	port: 4000,
	routes: { '/mcp': (request, server) => mcp.fetch(request, { server }) },
});
```

### graxia-router: unknown command "\<name>" / \<command> does not take "\<flag>" / \<flag> needs a value

A usage error, exit 2. The commands are `start`, `compose` and `check`; each takes the flags
`graxia-router --help` lists, and a flag with a value takes it after a space or an `=`:
`--out supergraph.graphql`.

### graxia-router: PORT must be a whole number from 0 to 65535, got "abc"

The `PORT` environment variable is used when the config has no `server.port`, and it is not a port
(a word, a negative number, a number above 65535). The command exits 2 before it listens. Fix the
variable, or set `server.port` in the config, which takes precedence.

### router config: compose needs the subgraphs option: the supergraph option is already composed

`compose` composes the config's `subgraphs`. Add `subgraphs` to the config you give it, or use the
supergraph you already have.

### compose --check: cannot read \<file>. Pass the path of the previous supergraph SDL.

The file after `--check` does not exist or cannot be read (exit 2). On the first run of a pipeline
write the supergraph with `--out` and commit it; later runs compare against it.

### previous supergraph: … (compose --check with a file that is not a supergraph)

The file after `--check` exists but does not compose as a supergraph (exit 2): it is empty, truncated or
a plain schema. The message starts with `previous supergraph:` and gives a `Fix:`. Pass the supergraph
that `compose --out` wrote. A `next supergraph:` error is the config's own composition and exits 1.

### compose --check: the supergraph has breaking changes

Exit 1. Each change printed above it is `BREAKING <TYPE>: <what changed>` with a `Fix:` line: a field or
type removed, an argument made required, a type changed. Restore it, deprecate it first, or accept the
change by committing the new supergraph as the one to compare against.

### /readyz answers 503

The body says why, with the header `cache-control: no-store`:

```json
{ "status": "unavailable", "reason": "starting" }
```

`starting`: no supergraph is served yet; the router is reading the subgraphs' SDL or the supergraph file
or url (the CLI prints "listening on" before this, since it listens at once). If it never turns `200`, the
load failed: see the logs, the process then exits 1.

```json
{ "status": "unavailable", "reason": "disposing" }
```

`disposing`: a stop began. The listener stays up for `health.drainDelayMs` (1 s by default) so that the
orchestrator sees it and routes traffic elsewhere; then it closes and new connections are refused.
`/healthz` stays `200` in both. A method other than `GET` or `HEAD` on a probe path gets `405` with
`allow: GET, HEAD`.

### second signal: exiting without draining

A second `SIGINT` or `SIGTERM` while `start` drains. The process exits 1 at once, without waiting for the
requests in flight. Send one signal and give the drain (`shutdownTimeout`) its time.

### dev needs the subgraphs option: it composes them and watches their SDL

`graxia-router dev` composes the config's `subgraphs`; a config with only a `supergraph` has nothing to recompose. Add `subgraphs: { name: { url } }`, or use `start` for a finished supergraph. Exit code `2`.

### router config: dev.\<key> …

The `dev` block is checked at start like the rest of the config, and the message names the key path: `dev.debounceMs` must be a whole number of milliseconds, `dev.events` must be `false` or a path that starts with `/`, `dev.watch` must be `false` or an array of paths, and a name under `dev.sdl` or `dev.commands` must be a key of `subgraphs`. `dev.commands.<name>` also needs `subgraphs.<name>.url`, which `dev` waits on. Exit code `2`.

### dev: the \<name> subgraph could not be started

`Bun.spawn` refused `dev.commands.<name>.cmd` (not found, or the `cwd` is missing). The command runs with no shell: give it as an array, `['bun', 'run', 'src/server.ts']`, and check `cwd`. Exit code `1`.

### dev: the \<name> subgraph exited with code N before \<url> answered

The message reads `exited with SIGKILL before …` (or another signal) when the process was killed instead of exiting, for example by the out-of-memory killer. The command ended before its url answered, so there is nothing to compose. Its output is printed above, prefixed with `[name]`: run the command alone to see why, and check that it listens on the port of `subgraphs.<name>.url` (`dev` sets `PORT` to that port). Exit code `1`.

### dev: the \<name> subgraph did not answer at \<url> within N ms

The process runs, but nothing answers at its url. Check that it listens on that url (and `PORT`), or raise `dev.commands.<name>.readyTimeoutMs` (30 000 by default) for a slow start. Exit code `1`.

### graxia-router dev: the first composition failed, so there is no supergraph to serve

The subgraphs did not compose when `dev` started, and there is no earlier supergraph to keep serving. Read the errors above (file, line, fix), fix them and run `dev` again. Once it runs, a later error keeps the last good supergraph serving instead.

### graxia-router dev: the last good supergraph keeps serving

A recomposition failed after a change. The router still serves the previous supergraph; the errors (file, line, fix) are printed and sent as an `error` event on the dev stream. Save a fix: `dev` prints `recovered` and sends the `recovered` event. If a file did not trigger it, check that it is in `dev.sdl` or under `dev.watch`.

### [\<name>] exited with code N. The router keeps running

A subgraph started by `dev` ended after the router was up. Requests to its fields fail until you fix it and restart `dev`.

### graxia-router dev: recomposition failed: \<message>

`dev` could not run a recomposition at all (as opposed to a composition error): an unexpected failure, such as the temporary supergraph file that could not be written. The previous supergraph keeps serving. (A supergraph the router refuses is the case of [the last good supergraph keeps serving](#graxia-router-dev-the-last-good-supergraph-keeps-serving).) Read the message, fix its cause and save again.

### graxia-router dev: a watcher failed: \<message>. Restart dev to watch again.

A file watcher stopped (a watched directory was removed or renamed, or the system ran out of watchers). `dev` keeps serving but no longer recomposes on its own. Restart `dev`; if the system limit is the cause, raise it or narrow `dev.watch`.

### graxia-router dev: the event stream at \<path> is open on \<hostname>

`server.hostname` makes `dev` listen beyond the loopback address, and the event stream has no authentication and carries file paths. Leave `server.hostname` unset (`dev` then listens on `127.0.0.1`), or set `dev.events` to `false`.

### router config: dev.events is \<path>, which is the router endpoint (path)

The message ends `which is the router endpoint (path)`, `which is the liveness probe (health.livePath)` or `which is the readiness probe (health.readyPath)`. `dev.events` may not be the router's `path` (`/graphql` by default), the liveness probe (`/healthz`) or the readiness probe (`/readyz`): the stream would hide it. Use another path, such as `/__graxia/dev/events`, or `false`. Exit code `2`.

### No `extensions.queryPlan` in the response

The extension is added only when the `explain` option is on, core's `maskErrors` is `false`, and the request sends `x-graxia-explain: 1` (the value must be exactly `1`). `graxia-router dev` sets the option for you unless the config says `explain: false`. A streamed result (`@defer`, `@stream`) and a subscription never carry it. See [explain over HTTP](./guide/plan-cache.md#explain-over-http).

```sh
curl -s localhost:4000/graphql -H 'content-type: application/json' -H 'x-graxia-explain: 1' -d '{"query":"{ __typename }"}'
```

### dev: cannot watch the files of dev.sdl and dev.watch

The directory of a watched path does not exist. Create it, or remove the path from `dev.sdl` or `dev.watch`. Exit code `2`.

### The MCP tools of supergraph \<id> are stopped: supergraph \<id> cannot be served as tools

`routerMcp` could not build the MCP server for the supergraph the router swapped to (`MCP_SWAP_FAILED`). The reason follows in the message: most often a persisted operation that no longer validates against the new schema (a field removed, a type renamed), or a `tags` function that threw. The tools of the previous supergraph are stopped (calls already running finish), the endpoint answers `503` with a JSON-RPC error whose `data.code` is `MCP_SWAP_FAILED` and `data.fix` says what to do, and the failure is reported to `onError` once, with the reason. The reason is in the 503 `message` only on an unmasked router (`maskErrors: false`, `graxia-router dev`); under `maskErrors` (the default) the `message` is generic and the reason is in `onError` (the router logs by default). The router already serves the new supergraph. A stale tool list would not carry what the new supergraph changes, a `@tag` added to a field for one, so the endpoint fails closed. Fix the operations (or the options) so they fit the new supergraph, then call `mcp.refresh()`, which tries it again. See [MCP over the supergraph](./guide/mcp.md#when-the-supergraph-changes).

```ts
const outcome = await mcp.refresh();
if (outcome.error) console.error(outcome.error.fix);
```

### The MCP server cannot serve supergraph \<id>

The first build failed (`MCP_START_FAILED`): `mcp.ready` rejects and the endpoint answers `503` with a JSON-RPC error until a build succeeds. The reason follows in the message, as above. Fix the persisted operations or the options, then call `mcp.refresh()`; the endpoint serves from then on.

### routerMcp could not read the supergraph's @tag directives

`tags` is set and the public schema could not be rebuilt with its tags read as permissions. The message ends with the schema error. It is reported as `MCP_SWAP_FAILED` or `MCP_START_FAILED` with this text as the reason. Remove `tags` to serve without it, and file the supergraph that triggers it as an issue.

### routerMcp needs a router made by createRouter: this object does not expose the generation it serves.

A `GraxiaConfigError` from `routerMcp`, raised by `mcp.ready`, `mcp.fetch()` and `mcp.refresh()` (they reject) and by `mcp.metadata()` (it throws synchronously; the endpoint does not answer `503`, and `routerMcp(...)` itself returns without throwing): the value passed as `router` is not what `createRouter` returned (a wrapper that copies a few methods, a spread of the router, a mock, or a plain `createGraxia` instance). `routerMcp` reads the supergraph generation the router serves through an internal handle, which only the router itself carries, and follows it on every supergraph swap. Pass the router as `createRouter` returned it:

```ts
import { createRouter } from '@softistx/graxia-router';
import { routerMcp } from '@softistx/graxia-router/mcp';

const router = createRouter({ supergraph: { file: 'supergraph.graphql' } });
const mcp = routerMcp(router);
```
