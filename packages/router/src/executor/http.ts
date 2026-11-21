import type { ForwardOptions } from '../forward';
import type { SubgraphTarget, Transport } from './call';
import { createExecutor, type SubgraphExecutor } from './executor';

/** The transport over Bun's `fetch`: no redirect is followed. */
export function httpTransport(url: string): Transport {
	return (init) => fetch(url, { ...init, redirect: 'manual' });
}

/** What {@link createHttpExecutor} needs to know about a subgraph. */
export interface HttpExecutorOptions
	extends ForwardOptions,
		Pick<SubgraphTarget, 'timeoutMs' | 'sign'> {
	/** Its GraphQL endpoint. */
	readonly url: string;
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
