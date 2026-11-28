import { GraxiaConfigError } from '@softistx/graxia';
import {
	assertSigningKey,
	SUBGRAPH_TOKEN_HEADER,
	type SubgraphKey,
	type SubgraphKeySet,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';
import type { RouterPlugin } from '../plugins/types';
import { HOP_BY_HOP_HEADERS } from './propagate';

/** The `signing` option: how the router signs its calls when it has `keys`. */
export interface SigningOptions {
	/**
	 * How long a token stays valid, in seconds; 30 by default. A subgraph
	 * refuses a token that lives longer than its `maxTtlSeconds` (300 by default).
	 */
	ttlSeconds?: number;
	/**
	 * The token version: 2 (default) signs the headers of each call (all of
	 * them but the hop-by-hop ones, `host`, `content-length` and
	 * `accept-encoding`) with the body, so a captured call cannot be replayed
	 * with forged identity headers; 1 signs the body only, for a rollout
	 * where the subgraphs do not take v2 yet.
	 */
	version?: 1 | 2;
}

/** What a call adds to the body it signs. */
export interface SignCall {
	/** A WebSocket: the token covers the connection and no header. */
	ws?: boolean;
	/** The headers of the call: a v2 token covers them. */
	headers?: Headers;
}

/** The headers a v2 token never covers: the token itself and what a proxy or the transport rewrites. */
const UNSIGNED_HEADERS = new Set([
	SUBGRAPH_TOKEN_HEADER,
	'content-length',
	'host',
	'accept-encoding',
	...HOP_BY_HOP_HEADERS,
]);

/** The names of the headers a call sends that its token covers. */
export function signedNames(headers: Headers): string[] {
	const names = new Set<string>();
	for (const name of headers.keys()) {
		if (!UNSIGNED_HEADERS.has(name.toLowerCase()))
			names.add(name.toLowerCase());
	}
	return [...names];
}

/**
 * Signs the body of a call to the named subgraph: the token of
 * `x-graxia-subgraph-token`. Each token has its own nonce. For a socket
 * (`ws`) the token covers the connection, not a body: it goes in the
 * `connection_init` payload. A v2 token also covers `call.headers`.
 */
export type Signer = (
	subgraph: string,
	body: string,
	call?: SignCall,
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
	const { ttlSeconds, version = 2 } = (signing ?? {}) as SigningOptions;
	if (version !== 1 && version !== 2)
		throw new GraxiaConfigError(
			`signing.version must be 1 or 2, not ${JSON.stringify(version)}.`,
		);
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
	return (name, body, call) =>
		signSubgraphToken({
			name,
			key,
			...(call?.ws ? { ws: true as const } : { body }),
			ttlSeconds,
			nonce: true,
			...(version === 2
				? {
						coverHeaders:
							call?.ws || !call?.headers ? [] : signedNames(call.headers),
						...(call?.headers ? { headers: call.headers } : {}),
					}
				: {}),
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
				await sign(subgraph, body, { ws: transport === 'ws', headers }),
			);
		},
	};
}
