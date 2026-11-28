import {
	createTransport,
	type SubscriptionClient,
	type Transport,
	type TransportRequest,
	type TransportResponse,
} from '@graphiql/toolkit';
import type { ExecutionResult } from 'graphql';
import { createClient } from 'graphql-ws';
import { operationOf } from './operation';
import { type SseResponseInfo, sseOperation } from './sse';

/** What the transport needs from the page's config. */
export interface TransportConfig {
	subscriptions: 'ws' | 'sse' | false;
}

/** The parts a spec replaces: the graphql-ws client and `fetch`. */
export interface TransportDeps {
	wsClient?: SubscriptionClient;
	fetch?: typeof fetch;
}

export const NO_SUBSCRIPTIONS =
	'graxia: this endpoint has no subscription transport (subscriptions are off)';

// Copies the toolkit's private `toSubscriptionResponse`/`byteLength` (AGENTS.md, Deliberate duplication).
const byteLength = (value: string): number =>
	new TextEncoder().encode(value).length;

/** One graphql-sse event as the response pane reads it. */
function toResponse(
	event: unknown,
	info: SseResponseInfo | undefined,
	startMs: number,
	requestBytes: number,
): TransportResponse {
	const errors = (event as { errors?: unknown } | null)?.errors;
	return {
		ok: (info?.ok ?? true) && (!Array.isArray(errors) || errors.length === 0),
		method: 'POST',
		...(info
			? {
					status: info.status,
					statusText: info.statusText,
					headers: info.headers,
				}
			: {}),
		body: event as TransportResponse['body'],
		timing: { totalMs: performance.now() - startMs },
		size: {
			request: requestBytes,
			response: byteLength(JSON.stringify(event)),
		},
	};
}

/** A subscription over SSE: the editor's headers go with it, `return()` aborts it. */
function sseSubscription(
	url: string,
	request: TransportRequest,
	fetchImpl: typeof fetch | undefined,
): AsyncIterableIterator<TransportResponse> {
	const controller = new AbortController();
	const abort = () => controller.abort();
	const release = () => request.signal?.removeEventListener('abort', abort);
	request.signal?.addEventListener('abort', abort, { once: true });
	if (request.signal?.aborted) controller.abort();
	let info: SseResponseInfo | undefined;
	const body = {
		query: request.query,
		operationName: request.operationName ?? undefined,
		variables: request.variables,
		extensions: request.extensions,
	};
	const requestBytes = byteLength(JSON.stringify(body));
	const startMs = performance.now();
	const source = sseOperation(
		url,
		body,
		request.headers ?? {},
		controller.signal,
		(received) => {
			info = received;
		},
		fetchImpl,
	);
	return {
		async next() {
			let result: IteratorResult<ExecutionResult>;
			try {
				result = await source.next();
			} catch (error) {
				release();
				throw error;
			}
			if (result.done) {
				release();
				return { done: true, value: undefined };
			}
			return {
				done: false,
				value: toResponse(result.value, info, startMs, requestBytes),
			};
		},
		async return() {
			release();
			controller.abort();
			await source.return(undefined);
			return { done: true, value: undefined };
		},
		[Symbol.asyncIterator]() {
			return this;
		},
	};
}

function subscriptionClient(
	config: TransportConfig,
	url: string,
	deps: TransportDeps,
): SubscriptionClient {
	if (config.subscriptions === 'ws')
		// graphql-ws yields the same payloads as the toolkit's `FormattedExecutionResult`;
		// only the optional-property typing differs.
		return (
			deps.wsClient ??
			(createClient({
				url: url.replace(/^http/, 'ws'),
			}) as unknown as SubscriptionClient)
		);
	return {
		iterate() {
			throw new Error(NO_SUBSCRIPTIONS);
		},
	};
}

/**
 * The page's GraphiQL transport: POST only (no OPTIONS discovery, never a GET or
 * QUERY), subscriptions over graphql-ws, over SSE with the editor's headers, or refused.
 */
export function buildTransport(
	config: TransportConfig,
	url: string,
	deps: TransportDeps = {},
): Transport {
	const base = createTransport({
		url,
		supportedMethods: ['POST'],
		subscriptionClient: subscriptionClient(config, url, deps),
		...(deps.fetch ? { fetch: deps.fetch } : {}),
	});
	if (config.subscriptions !== 'sse') return base;
	return {
		get url() {
			return base.url;
		},
		get method() {
			return base.method;
		},
		get supportedMethods() {
			return base.supportedMethods;
		},
		send: (request) =>
			operationOf(request) === 'subscription'
				? sseSubscription(url, request, deps.fetch)
				: base.send(request),
	};
}
