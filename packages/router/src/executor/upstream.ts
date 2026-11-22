import { SubgraphError } from '../errors';
import type { SubgraphTarget } from './call';
import type { SubgraphResult } from './response';

/** How a subgraph is reached for a subscription: over server-sent events or over graphql-transport-ws. */
export type SubscriptionTransport = 'sse' | 'ws';

/** The subscription transports, as the `subscriptions` option spells them. */
export const SUBSCRIPTION_TRANSPORTS: readonly SubscriptionTransport[] = [
	'sse',
	'ws',
];

/**
 * One open subscription to a subgraph: the results it sends, read one at a
 * time, until it completes (`done`), fails (a thrown {@link SubgraphError}) or
 * is closed.
 */
export interface Upstream {
	/** The HTTP status of the answer (101 for a socket). */
	readonly status: number;
	/** The headers of the answer; none for a socket. */
	readonly headers: Headers;
	next(): Promise<IteratorResult<SubgraphResult, void>>;
	/** Closes the subscription upstream; a pending `next` resolves done. Idempotent. */
	close(): Promise<void>;
}

/** The deadline of opening one upstream, and the signal that stops it. */
export interface Link {
	/** Aborted when the router closes the upstream, when the opening times out, or when the client leaves. */
	readonly signal: AbortSignal;
	/** Stops the upstream. */
	abort(): void;
	/** The upstream is open: the opening deadline no longer applies. */
	established(): void;
	/** The error a failed opening or read is reported as: a timeout when the deadline fired, else `fallback`; what the abort threw when the client left. */
	explain(error: unknown, fallback: () => SubgraphError): unknown;
}

/**
 * The deadline of one subscription's opening: `timeoutMs` covers reaching the
 * subgraph (the answer's headers, or the socket's acknowledgement), never the
 * life of the subscription, which is as long as the client stays.
 */
export function link(target: SubgraphTarget, client?: AbortSignal): Link {
	const own = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		own.abort();
	}, target.timeoutMs);
	return {
		signal: client ? AbortSignal.any([client, own.signal]) : own.signal,
		abort: () => {
			clearTimeout(timer);
			own.abort();
		},
		established: () => clearTimeout(timer),
		explain(error, fallback) {
			if (timedOut)
				return new SubgraphError(
					'SUBGRAPH_TIMEOUT',
					target.subgraph,
					`The ${target.subgraph} subgraph did not accept the subscription within ${target.timeoutMs} ms.`,
					{ cause: error },
				);
			if (client?.aborted) return error;
			return error instanceof SubgraphError ? error : fallback();
		},
	};
}

/** A result that has not been read yet, or the end of the stream. */
export const DONE: IteratorResult<SubgraphResult, void> = {
	done: true,
	value: undefined,
};
