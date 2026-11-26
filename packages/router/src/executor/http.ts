import type { ForwardOptions } from '../forward';
import type { SubgraphTarget, Transport } from './call';
import { createExecutor, type SubgraphExecutor } from './executor';
import type { SubscriptionTransport } from './upstream';

/** The transport over Bun's `fetch`: no redirect is followed. */
export const httpTransport: Transport = (url, init) =>
	fetch(url, { ...init, redirect: 'manual' });

/** What {@link createHttpExecutor} needs to know about a subgraph. */
export interface HttpExecutorOptions
	extends ForwardOptions,
		Pick<SubgraphTarget, 'timeoutMs' | 'maxResponseBytes'> {
	/** Its GraphQL endpoint. */
	readonly url: string;
	/** How a subscription reaches it: server-sent events (`sse`, the default) or graphql-transport-ws (`ws`). */
	readonly subscriptions?: SubscriptionTransport | undefined;
}

/**
 * The executor of one subgraph over Bun's `fetch`: a JSON `POST` per request
 * of the stitched schema. No client header is forwarded and no redirect is
 * followed.
 */
export function createHttpExecutor({
	subscriptions = 'sse',
	...options
}: HttpExecutorOptions): SubgraphExecutor {
	return createExecutor({
		...options,
		via:
			subscriptions === 'ws'
				? { kind: 'ws' }
				: { kind: 'sse', transport: httpTransport },
		where: `at ${options.url}`,
		transport: httpTransport,
	});
}
