import { SUBGRAPH_TOKEN_HEADER } from '@softistx/graxia-federation/token';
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

/** Signs the body of a call to the named subgraph: the token of `x-graxia-subgraph-token`. */
export type Signer = (subgraph: string, body: string) => Promise<string>;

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
	readonly transport: Transport;
	/** Signs each call when the router has `keys`. */
	readonly sign?: Signer | undefined;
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
	 * Sends `body`, signed when the router has keys, with `headers` in place
	 * of the router's own and over `transport` in place of the target's. The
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
			// Outside the `try`: a key that cannot sign is a configuration error, not the subgraph's failure.
			const token = await target.sign?.(target.subgraph, body);
			const sent: Record<string, string> = headers
				? Object.fromEntries(headers)
				: { ...HEADERS };
			// Last, so no hook replaces the signature.
			if (token) sent[SUBGRAPH_TOKEN_HEADER] = token;
			const timer = setTimeout(() => timeout.abort(), target.timeoutMs);
			try {
				const response = await transport(target.url, {
					method: 'POST',
					headers: sent,
					body,
					signal,
				});
				const result = await readResult(response, target.subgraph);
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
 * One `POST` of `body` to a subgraph, signed when the router has keys, cut by
 * the router's timeout and by the client's abort. Resolves to the GraphQL
 * response; throws the {@link SubgraphError} that names the failure, or what
 * the abort threw when the client left.
 */
export async function callSubgraph(
	target: SubgraphTarget,
	body: string,
	client?: AbortSignal,
): Promise<SubgraphResult> {
	return (await openCall(target, client).send(body)).result;
}
