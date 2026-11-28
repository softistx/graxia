import type {
	Transport,
	TransportRequest,
	TransportResponse,
} from '@graphiql/toolkit';
import { operationOf } from './operation';
import { EXPLAIN_HEADER, type PlanStore } from './plan';

const isPromise = (value: unknown): value is Promise<unknown> =>
	typeof (value as { then?: unknown })?.then === 'function';

/** The introspection the page sends to build its schema: it has no plan to show. */
const isIntrospection = (request: TransportRequest): boolean =>
	request.operationName === 'IntrospectionQuery';

/** A single body: not a batch, not a `@defer`/`@stream` chunk. */
function singleBody(response: TransportResponse): unknown {
	const { body } = response;
	if (Array.isArray(body)) return undefined;
	return (body as { hasNext?: unknown }).hasNext ? undefined : body;
}

/**
 * Wraps a transport: each request sends `x-graxia-explain: 1`. Each operation
 * you run first resets the tab to "no plan"; the single response a query or
 * mutation gets back (one chunk, once the stream ends) then sets its plan. A
 * subscription, a `@defer` answer, a batch, an aborted run or an error leaves
 * "no plan", never the previous operation's. The schema introspection leaves
 * the tab as it was.
 */
export function explainTransport(
	transport: Transport,
	store: PlanStore,
): Transport {
	const keep = (response: TransportResponse) => {
		const body = singleBody(response);
		if (body !== undefined) store.set(body);
	};
	return {
		get url() {
			return transport.url;
		},
		get method() {
			return transport.method;
		},
		get supportedMethods() {
			return transport.supportedMethods;
		},
		send(request) {
			const tracked =
				!isIntrospection(request) && operationOf(request) !== 'subscription';
			if (!isIntrospection(request)) store.set({});
			const returned = transport.send({
				...request,
				headers: { ...request.headers, [EXPLAIN_HEADER]: '1' },
			});
			if (isPromise(returned))
				return returned.then((response) => {
					if (tracked) keep(response as TransportResponse);
					return response as TransportResponse;
				});
			return {
				[Symbol.asyncIterator]() {
					const inner = returned[Symbol.asyncIterator]();
					const seen: TransportResponse[] = [];
					return {
						next: async () => {
							const result = await inner.next();
							if (result.done) {
								if (tracked && seen.length === 1 && seen[0]) keep(seen[0]);
							} else seen.push(result.value);
							return result;
						},
						return: (value?: unknown) =>
							inner.return?.(value) ??
							Promise.resolve({ done: true as const, value: undefined }),
					};
				},
			};
		},
	};
}
