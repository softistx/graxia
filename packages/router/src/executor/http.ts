import type { FederationSubschemaConfig } from '@graphql-tools/federation';
import { exposedError } from '@softistx/graxia';
import { print } from 'graphql';
import { SubgraphError, toThrown } from '../errors';
import { type ForwardOptions, forwardErrors } from '../forward';
import { callSubgraph, httpTransport, type SubgraphTarget } from './call';
import type { SubgraphResult } from './response';

/** What the stitched schema calls to reach one subgraph. */
export type SubgraphExecutor = FederationSubschemaConfig['executor'];

/** One request of the stitched schema to a subgraph. */
type SubgraphRequest = Parameters<SubgraphExecutor>[0];

/** What an executor needs: where its subgraph is, and how its errors are forwarded. */
export type ExecutorOptions = SubgraphTarget & ForwardOptions;

/** What {@link createHttpExecutor} needs to know about a subgraph. */
export interface HttpExecutorOptions
	extends ForwardOptions,
		Pick<SubgraphTarget, 'timeoutMs' | 'sign'> {
	/** Its GraphQL endpoint. */
	readonly url: string;
}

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

/**
 * The executor of one subgraph over its transport: a JSON `POST` per request
 * of the stitched schema. No client header is forwarded.
 */
export function createExecutor(options: ExecutorOptions): SubgraphExecutor {
	const call = async (request: SubgraphRequest): Promise<SubgraphResult> => {
		if (request.operationType === 'subscription')
			throw exposedError(
				'SUBSCRIPTION_NOT_SUPPORTED',
				'The router does not serve subscriptions yet.',
				{ fix: 'Send the subscription to the subgraph that owns it.' },
			);
		const body = JSON.stringify({
			query: print(request.document),
			variables: request.variables,
			operationName: request.operationName,
		});
		const { data, errors } = await callSubgraph(
			options,
			body,
			clientSignal(request),
		).catch((error: unknown) => {
			if (!(error instanceof SubgraphError)) throw error;
			throw toThrown(error, options.exposeErrors);
		});
		// Outside the call: a failure here is the router's own, not the subgraph's.
		return errors ? { data, errors: forwardErrors(errors, options) } : { data };
	};
	return call as SubgraphExecutor;
}

/**
 * The executor of one subgraph over Bun's `fetch`: a JSON `POST` per request
 * of the stitched schema. No client header is forwarded and no redirect is
 * followed.
 */
export function createHttpExecutor(
	options: HttpExecutorOptions,
): SubgraphExecutor {
	return createExecutor({
		...options,
		where: `at ${options.url}`,
		transport: httpTransport(options.url),
	});
}
