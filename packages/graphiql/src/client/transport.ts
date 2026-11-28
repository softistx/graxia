import {
	createTransport,
	type SubscriptionClient,
	type Transport,
	type TransportRequest,
	type TransportResponse,
} from '@graphiql/toolkit';
import { getOperationAST, parse } from 'graphql';
import { createClient } from 'graphql-ws';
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

function isSubscription(request: TransportRequest): boolean {
	try {
		const ast = getOperationAST(parse(request.query), request.operationName);
		return ast?.operation === 'subscription';
	} catch {
		return false;
	}
}

const byteLength = (value: string): number =>
	new TextEncoder().encode(value).length;

/** One graphql-sse event as the response pane reads it. */
function toResponse(
	event: unknown,
	info: SseResponseInfo | undefined,
	startMs: number,
): TransportResponse {
	const errors = (event as { errors?: unknown } | null)?.errors;
	return {
		ok: !Array.isArray(errors) || errors.length === 0,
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
		size: { response: byteLength(JSON.stringify(event)) },
	};
}

/** A subscription over SSE: the editor's headers go with it, `return()` aborts it. */
function sseSubscription(
	url: string,
	request: TransportRequest,
	fetchImpl: typeof fetch | undefined,
): AsyncIterableIterator<TransportResponse> {
	const controller = new AbortController();
	request.signal?.addEventListener('abort', () => controller.abort(), {
		once: true,
	});
	if (request.signal?.aborted) controller.abort();
	let info: SseResponseInfo | undefined;
	const body = {
		query: request.query,
		operationName: request.operationName ?? undefined,
		variables: request.variables,
		extensions: request.extensions,
	};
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
			const result = await source.next();
			return result.done
				? { done: true, value: undefined }
				: { done: false, value: toResponse(result.value, info, startMs) };
		},
		async return() {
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
			isSubscription(request)
				? sseSubscription(url, request, deps.fetch)
				: base.send(request),
	};
}
