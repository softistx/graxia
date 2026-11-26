import { SubgraphError } from '../errors';
import { readResult, type SubgraphResult } from './response';

/** One JSON `POST` to a subgraph, as a transport receives it. */
export interface TransportInit {
	readonly method: 'POST';
	readonly headers: Readonly<Record<string, string>>;
	readonly body: string;
	/** Aborted by the router's timeout, or when the client leaves. */
	readonly signal: AbortSignal;
}

/**
 * How a request reaches a subgraph: Bun's `fetch` to its url, or the `fetch`
 * of an app in this process.
 */
export type Transport = (url: string, init: TransportInit) => Promise<Response>;

/** What a call needs to know about the subgraph it goes to. */
export interface SubgraphTarget {
	/** The subgraph's name, as composed. */
	readonly subgraph: string;
	/** The endpoint the transport is given. */
	readonly url: string;
	/** Where it is, for a message: `at http://…` or `in process`. */
	readonly where: string;
	/** How long one call may take, body included. */
	readonly timeoutMs: number;
	/** The most bytes of one response body the router reads; 10 MiB when unset. */
	readonly maxResponseBytes?: number | undefined;
	readonly transport: Transport;
}

const HEADERS = {
	'content-type': 'application/json',
	accept: 'application/graphql-response+json, application/json',
};

/** Names a failed call: a timeout when the router's own timer fired, else what was thrown. */
function toSubgraphError(
	error: unknown,
	timedOut: boolean,
	{ subgraph, where, timeoutMs }: SubgraphTarget,
): SubgraphError {
	if (timedOut)
		return new SubgraphError(
			'SUBGRAPH_TIMEOUT',
			subgraph,
			`The ${subgraph} subgraph did not answer within ${timeoutMs} ms.`,
			{ cause: error },
		);
	if (error instanceof SubgraphError) return error;
	return new SubgraphError(
		'SUBGRAPH_UNAVAILABLE',
		subgraph,
		`The ${subgraph} subgraph could not be reached ${where}.`,
		{ cause: error },
	);
}

/** What a subgraph answered: its GraphQL response, and the status and headers it came with. */
export interface SubgraphAnswer {
	readonly result: SubgraphResult;
	readonly status: number;
	readonly headers: Headers;
}

/** One call to a subgraph that is not sent yet. */
export interface OpenCall {
	/** Aborted by the router's timeout, once the call is sent, or when the client leaves. */
	readonly signal: AbortSignal;
	/**
	 * Sends `body` with `headers` in place of the router's own and over
	 * `transport` in place of the target's: the signature of a signed call is
	 * one of these headers (see `security/sign.ts`). The
	 * timeout starts here. Throws the {@link SubgraphError} that names the
	 * failure, or what the abort threw when the client left.
	 */
	send(
		body: string,
		headers?: Headers,
		transport?: Transport,
	): Promise<SubgraphAnswer>;
}

/** The headers of a call when nothing changes them. */
export function defaultHeaders(): Headers {
	return new Headers(HEADERS);
}

/** Prepares one `POST` to a subgraph, cut by the router's timeout and by the client's abort. */
export function openCall(
	target: SubgraphTarget,
	client?: AbortSignal,
): OpenCall {
	const timeout = new AbortController();
	const signal = client
		? AbortSignal.any([client, timeout.signal])
		: timeout.signal;
	return {
		signal,
		async send(body, headers, transport = target.transport) {
			const sent: Record<string, string> = headers
				? Object.fromEntries(headers)
				: { ...HEADERS };
			const timer = setTimeout(() => timeout.abort(), target.timeoutMs);
			try {
				const response = await transport(target.url, {
					method: 'POST',
					headers: sent,
					body,
					signal,
				});
				const result = await readResult(
					response,
					target.subgraph,
					target.maxResponseBytes,
				);
				return { result, status: response.status, headers: response.headers };
			} catch (error) {
				// The client left: core answers the abort itself, there is no subgraph failure to name.
				if (client?.aborted && !timeout.signal.aborted) throw error;
				throw toSubgraphError(error, timeout.signal.aborted, target);
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

/**
 * One `POST` of `body` to a subgraph, with `headers` in place of the router's
 * own, cut by the router's timeout and by the client's abort. No phase runs
 * around it, so nothing signs it. Resolves to the GraphQL
 * response; throws the {@link SubgraphError} that names the failure, or what
 * the abort threw when the client left.
 */
export async function callSubgraph(
	target: SubgraphTarget,
	body: string,
	client?: AbortSignal,
	headers?: Headers,
): Promise<SubgraphResult> {
	return (await openCall(target, client).send(body, headers)).result;
}
