import type { FederationSubschemaConfig } from '@graphql-tools/federation';
import { exposedError } from '@softistx/graxia';
import { print } from 'graphql';
import { SubgraphError, toThrown } from '../errors';
import { type ForwardOptions, forwardErrors } from '../forward';
import { readResult, type SubgraphResult } from './response';

/** What the stitched schema calls to reach one subgraph. */
export type SubgraphExecutor = FederationSubschemaConfig['executor'];

/** One request of the stitched schema to a subgraph. */
type SubgraphRequest = Parameters<SubgraphExecutor>[0];

/** What {@link createHttpExecutor} needs to know about a subgraph. */
export interface HttpExecutorOptions extends ForwardOptions {
	/** Its GraphQL endpoint. */
	readonly url: string;
	/** How long one call may take, body included. */
	readonly timeoutMs: number;
}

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

/** One `POST` to the subgraph, cut by the router's timeout and by the client's abort. */
async function post(
	request: SubgraphRequest,
	options: HttpExecutorOptions,
): Promise<SubgraphResult> {
	const client = clientSignal(request);
	const timeout = new AbortController();
	const timer = setTimeout(() => timeout.abort(), options.timeoutMs);
	try {
		const response = await fetch(options.url, {
			method: 'POST',
			headers: HEADERS,
			redirect: 'manual',
			body: JSON.stringify({
				query: print(request.document),
				variables: request.variables,
				operationName: request.operationName,
			}),
			signal: client
				? AbortSignal.any([client, timeout.signal])
				: timeout.signal,
		});
		return await readResult(response, options.subgraph);
	} catch (error) {
		// The client left: core answers the abort itself, there is no subgraph failure to name.
		if (client?.aborted && !timeout.signal.aborted) throw error;
		throw toThrown(
			toSubgraphError(error, timeout.signal.aborted, options),
			options.exposeErrors,
		);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The executor of one subgraph over Bun's `fetch`: a JSON `POST` per request
 * of the stitched schema. No client header is forwarded and no redirect is
 * followed.
 */
export function createHttpExecutor(
	options: HttpExecutorOptions,
): SubgraphExecutor {
	const call = async (request: SubgraphRequest): Promise<SubgraphResult> => {
		if (request.operationType === 'subscription')
			throw exposedError(
				'SUBSCRIPTION_NOT_SUPPORTED',
				'The router does not serve subscriptions yet.',
				{ fix: 'Send the subscription to the subgraph that owns it.' },
			);
		const { data, errors } = await post(request, options);
		// Outside `post`: a failure here is the router's own, not the subgraph's.
		return errors ? { data, errors: forwardErrors(errors, options) } : { data };
	};
	return call as SubgraphExecutor;
}
