import type { FederationSubschemaConfig } from '@graphql-tools/federation';
import { exposedError } from '@softistx/graxia';
import { type GraphQLFormattedError, print } from 'graphql';
import { SubgraphError, tagSubgraph, toThrown } from '../errors';

/** What the stitched schema calls to reach one subgraph. */
export type SubgraphExecutor = FederationSubschemaConfig['executor'];

/** One request of the stitched schema to a subgraph. */
type SubgraphRequest = Parameters<SubgraphExecutor>[0];

/** The GraphQL response of a subgraph, as far as the router reads it. */
interface SubgraphResult {
	data?: Record<string, unknown> | null;
	errors?: readonly GraphQLFormattedError[];
}

/** What {@link createHttpExecutor} needs to know about a subgraph. */
export interface HttpExecutorOptions {
	/** The subgraph's name, as composed. */
	readonly subgraph: string;
	/** Its GraphQL endpoint. */
	readonly url: string;
	/** How long one call may take, body included. */
	readonly timeoutMs: number;
	/** Whether the client reads why a call failed (off in production). */
	readonly exposeErrors: boolean;
}

/** The statuses a proxy answers for a subgraph that is down. */
const DOWN = new Set([502, 503, 504]);

const HEADERS = {
	'content-type': 'application/json',
	accept: 'application/graphql-response+json, application/json',
};

/**
 * graphql 17 hands the operation's abort signal through `info`; upstream's
 * executors still look for `request.signal`, which nothing sets any more.
 */
function clientSignal(request: SubgraphRequest): AbortSignal | undefined {
	const info = request.info as
		| { getAbortSignal?: () => AbortSignal | undefined }
		| undefined;
	return info?.getAbortSignal?.();
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the body as a GraphQL response, or throws the {@link SubgraphError} that says why it is not one. */
async function readResult(
	response: Response,
	{ subgraph }: HttpExecutorOptions,
): Promise<SubgraphResult> {
	const text = await response.text();
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		body = undefined;
	}
	const { status } = response;
	// A GraphQL body is read whatever the status: a subgraph answers its refusals with a 4xx and `errors`.
	if (isRecord(body) && ('data' in body || Array.isArray(body['errors'])))
		return body as SubgraphResult;
	if (DOWN.has(status))
		throw new SubgraphError(
			'SUBGRAPH_UNAVAILABLE',
			subgraph,
			`The ${subgraph} subgraph is unavailable: its endpoint answered ${status}.`,
			{ status },
		);
	throw new SubgraphError(
		'SUBGRAPH_BAD_RESPONSE',
		subgraph,
		`The ${subgraph} subgraph answered ${status} with a body that is not a GraphQL response.`,
		{ status },
	);
}

/** Names a failed call: a timeout when the router's own timer fired, else what was thrown. */
function toSubgraphError(
	error: unknown,
	timedOut: boolean,
	{ subgraph, url, timeoutMs }: HttpExecutorOptions,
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
		`The ${subgraph} subgraph could not be reached at ${url}.`,
		{ cause: error },
	);
}

/**
 * The executor of one subgraph over Bun's `fetch`: a JSON `POST` per request
 * of the stitched schema, cut by the router's timeout and by the client's
 * abort. No client header is forwarded.
 */
export function createHttpExecutor(
	options: HttpExecutorOptions,
): SubgraphExecutor {
	const { subgraph, url, timeoutMs, exposeErrors } = options;
	const call = async (request: SubgraphRequest): Promise<SubgraphResult> => {
		if (request.operationType === 'subscription')
			throw exposedError(
				'SUBSCRIPTION_NOT_SUPPORTED',
				'The router does not serve subscriptions yet.',
				{ fix: 'Send the subscription to the subgraph that owns it.' },
			);
		const client = clientSignal(request);
		const timeout = new AbortController();
		const timer = setTimeout(() => timeout.abort(), timeoutMs);
		try {
			const response = await fetch(url, {
				method: 'POST',
				headers: HEADERS,
				body: JSON.stringify({
					query: print(request.document),
					variables: request.variables,
					operationName: request.operationName,
				}),
				signal: client
					? AbortSignal.any([client, timeout.signal])
					: timeout.signal,
			});
			const { data = null, errors } = await readResult(response, options);
			if (!errors) return { data };
			return {
				data,
				errors: exposeErrors
					? errors.map((error) => tagSubgraph(error, subgraph))
					: errors,
			};
		} catch (error) {
			// The client left: core answers the abort itself, there is no subgraph failure to name.
			if (client?.aborted && !timeout.signal.aborted) throw error;
			throw toThrown(
				toSubgraphError(error, timeout.signal.aborted, options),
				exposeErrors,
			);
		} finally {
			clearTimeout(timer);
		}
	};
	return call as SubgraphExecutor;
}
