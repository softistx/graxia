import type { RequestState } from '@softistx/graxia';
import type { DocumentNode, OperationTypeNode } from 'graphql';
import { SubgraphError, toThrown } from '../errors';
import type { ForwardOptions } from '../forward';
import type { RouterPluginEngine } from '../plugins/engine';
import {
	type After,
	type PhasedCall,
	runAfters,
	runError,
} from '../plugins/run';
import type { SubgraphFetch } from '../plugins/types';
import { defaultHeaders, type SubgraphTarget, type Transport } from './call';
import type { SubgraphResult } from './response';
import { openSse } from './sse-client';
import { type Fail, iterate, single } from './subscribe-iterate';
import type { Upstream } from './upstream';
import { openWs } from './ws-client';

/** How the router reaches a subgraph for a subscription. */
export type SubscribeVia =
	| { readonly kind: 'sse'; readonly transport: Transport }
	| { readonly kind: 'ws' };

/** What a subscription needs besides the request. */
export interface SubscribeOptions extends SubgraphTarget, ForwardOptions {
	readonly via: SubscribeVia;
	readonly phases: RouterPluginEngine;
}

/** One subscription of the stitched schema to a subgraph. */
export interface SubscribeRequest {
	readonly document: DocumentNode;
	readonly variables: Readonly<Record<string, unknown>>;
	readonly operationType: OperationTypeNode;
	/** The JSON `{ query, variables, operationName }` the subgraph is subscribed with. */
	readonly body: string;
	/** The operation's state; read only when a plugin hooks a phase around the call. */
	readonly state: () => RequestState;
	/** The operation's abort signal. */
	readonly client: AbortSignal | undefined;
}

/** The `x-graxia-subgraph-token` header a socket's token travels in until it is moved to the payload. */
const TOKEN_HEADER = 'x-graxia-subgraph-token';

/** The headers of a socket's upgrade: the call's own, without what only a JSON `POST` needs. */
function upgradeHeaders(headers: Headers): Headers {
	const upgrade = new Headers(headers);
	for (const name of ['content-type', 'accept', TOKEN_HEADER])
		upgrade.delete(name);
	return upgrade;
}

/** The router's headers for a subscription: an event stream is asked for. */
function subscriptionHeaders(via: SubscribeVia): Headers {
	const headers = defaultHeaders();
	if (via.kind === 'sse') headers.set('accept', 'text/event-stream');
	return headers;
}

/** Runs the `onSubgraphRequest` hooks once; a hook that answered in place of the subgraph gives its result. */
async function runRequestHooks(
	options: SubscribeOptions,
	request: SubscribeRequest,
	call: PhasedCall,
	headers: Headers,
	afters: After[],
	fetchOf: { send: SubgraphFetch },
): Promise<SubgraphResult | undefined> {
	const { via, phases } = options;
	const hookSignal = new AbortController().signal;
	let responded: SubgraphResult | undefined;
	for (const hook of phases.hooks.onSubgraphRequest) {
		const returned = await hook.run({
			subgraph: options.subgraph,
			url: options.url,
			document: request.document,
			variables: request.variables,
			operationType: request.operationType,
			transport: via.kind,
			headers,
			body: request.body,
			signal: request.client ?? hookSignal,
			attempt: 1,
			state: call.state,
			get fetch() {
				return fetchOf.send;
			},
			setFetch(fetch) {
				fetchOf.send = fetch;
			},
			respond(result) {
				responded = result;
			},
		});
		if (typeof returned === 'function') afters.push(returned);
		if (responded) return responded;
	}
	return undefined;
}

/** Opens the upstream of a subscription on its transport. */
function openUpstream(
	options: SubscribeOptions,
	request: SubscribeRequest,
	headers: Headers,
	send: SubgraphFetch,
): Promise<Upstream> {
	return options.via.kind === 'sse'
		? openSse(options, {
				body: request.body,
				headers,
				transport: send,
				client: request.client,
			})
		: openWs(options, {
				body: request.body,
				headers: upgradeHeaders(headers),
				token: headers.get(TOKEN_HEADER) ?? undefined,
				client: request.client,
			});
}

/** What a failure becomes: the error the hooks did not answer (a `retry` cannot replay a stream). */
function failureOf(
	options: SubscribeOptions,
	call: PhasedCall | undefined,
): Fail {
	return async (error) => {
		if (!(error instanceof SubgraphError)) throw error;
		const thrown = toThrown(error, options.exposeErrors);
		if (!call) throw thrown;
		try {
			const ended = await runError(
				options.phases.hooks.onSubgraphError,
				call,
				error,
				1,
			);
			if ('retry' in ended) throw thrown;
			return ended.result;
		} catch (hooked) {
			throw hooked === error ? thrown : hooked;
		}
	};
}

/**
 * One subscription to a subgraph, over server-sent events or
 * graphql-transport-ws as the subgraph is set. Resolves once the upstream
 * accepted it, to the iterator of its results: the stitched schema resolves
 * the fields of other subgraphs per result, through the executor of queries.
 * Rejects when it could not be opened. The phases of the plugins run as they
 * do for a call: `onSubgraphRequest` once, when it opens, `onSubgraphResponse`
 * for each result, `onSubgraphError` for a failure.
 */
export async function subscribeSubgraph(
	options: SubscribeOptions,
	request: SubscribeRequest,
): Promise<AsyncIterableIterator<SubgraphResult>> {
	const { via, phases } = options;
	const headers = subscriptionHeaders(via);
	const afters: After[] = [];
	const fetchOf = {
		send: via.kind === 'sse' ? via.transport : options.transport,
	};
	const call: PhasedCall | undefined = phases.perCall
		? {
				target: options,
				document: request.document,
				variables: request.variables,
				operationType: request.operationType,
				body: request.body,
				state: request.state(),
				client: request.client,
			}
		: undefined;
	const ended = (result?: SubgraphResult, error?: unknown) =>
		runAfters(afters, { result, error, retried: false });
	const fail = failureOf(options, call);
	try {
		const responded =
			call &&
			(await runRequestHooks(options, request, call, headers, afters, fetchOf));
		if (responded) {
			await ended(responded);
			return single(responded);
		}
		const upstream = await openUpstream(
			options,
			request,
			headers,
			fetchOf.send,
		);
		return iterate(options, upstream, call, afters, fail);
	} catch (error) {
		try {
			const answered = await fail(error);
			await ended(answered);
			return single(answered);
		} catch (thrown) {
			await ended(undefined, thrown).catch(() => {});
			throw thrown;
		}
	}
}
