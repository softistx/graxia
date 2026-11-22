import { GraxiaConfigError } from '@softistx/graxia';
import {
	assertSigningKey,
	SUBGRAPH_TOKEN_HEADER,
	type SubgraphKey,
	type SubgraphKeySet,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';
import type { RouterPlugin } from '../plugins/types';

/** The `signing` option: how the router signs its calls when it has `keys`. */
export interface SigningOptions {
	/**
	 * How long a token stays valid, in seconds; 30 by default. A subgraph
	 * refuses a token that lives longer than its `maxTtlSeconds` (300 by default).
	 */
	ttlSeconds?: number;
}

/**
 * Signs the body of a call to the named subgraph: the token of
 * `x-graxia-subgraph-token`. Each token has its own nonce. For a socket
 * (`ws`) the token covers the connection, not a body: it goes in the
 * `connection_init` payload.
 */
export type Signer = (
	subgraph: string,
	body: string,
	ws?: boolean,
) => Promise<string>;

/**
 * The signer of the `keys` and `signing` options: a token signed with the
 * current key, with a nonce of its own, so a subgraph that keeps a nonce
 * cache accepts it once. A key that cannot sign and a wrong `signing` are
 * refused here, when the router is created.
 */
export function signerOf(keys: unknown, signing: unknown): Signer | undefined {
	if (signing !== undefined && (typeof signing !== 'object' || !signing))
		throw new GraxiaConfigError(
			'The signing option of createRouter must be an object, such as { ttlSeconds: 30 }.',
		);
	const { ttlSeconds } = (signing ?? {}) as SigningOptions;
	if (
		ttlSeconds !== undefined &&
		(typeof ttlSeconds !== 'number' ||
			!Number.isFinite(ttlSeconds) ||
			ttlSeconds <= 0)
	)
		throw new GraxiaConfigError(
			'signing.ttlSeconds must be a positive number of seconds, such as 30.',
		);
	if (keys === undefined) {
		if (signing === undefined) return undefined;
		throw new GraxiaConfigError(
			'The signing option of createRouter needs the keys option: without a key no call is signed.',
		);
	}
	if (typeof keys !== 'object' || keys === null)
		throw new GraxiaConfigError(
			'The keys option of createRouter must be a subgraph key, { kid, secret }, or a key set, { current, previous? }.',
		);
	const key = keys as SubgraphKey | SubgraphKeySet;
	assertSigningKey(key);
	return (name, body, ws) =>
		signSubgraphToken({
			name,
			key,
			...(ws ? { ws: true as const } : { body }),
			ttlSeconds,
			nonce: true,
		});
}

/**
 * The router's last built-in around a subgraph call: it runs after the
 * `onSubgraphRequest` hook of every plugin and sets the token over the body
 * the call sends, so no hook forges or replaces it. Each attempt of a call is
 * signed again: a retry carries a new nonce.
 */
export function signing(sign: Signer): RouterPlugin {
	return {
		name: 'router:sign',
		async onSubgraphRequest({ subgraph, body, headers, transport }) {
			headers.set(
				SUBGRAPH_TOKEN_HEADER,
				await sign(subgraph, body, transport === 'ws'),
			);
		},
	};
}
