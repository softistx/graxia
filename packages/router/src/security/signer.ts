import { GraxiaConfigError } from '@softistx/graxia';
import {
	assertSigningKey,
	type OperationParams,
	SUBGRAPH_TOKEN_HEADER,
	type SubgraphKey,
	type SubgraphKeySet,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';
import { upgradeHeaders } from '../executor/upgrade-headers';
import type { RouterPlugin } from '../plugins/types';
import { type SignCall, signedNames, signingOf } from './sign';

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

/** The operation a `subscribe` payload (the signed body of a socket call) carries. */
function operationOf(body: string): OperationParams {
	const payload: unknown = JSON.parse(body);
	return typeof payload === 'object' && payload !== null
		? (payload as OperationParams)
		: {};
}

/**
 * The signer of the `keys` and `signing` options: a token signed with the
 * current key, with a nonce of its own, so a subgraph that keeps a nonce
 * cache accepts it once. A key that cannot sign and a wrong `signing` are
 * refused here, when the router is created.
 */
export function signerOf(keys: unknown, signing: unknown): Signer | undefined {
	const { ttlSeconds, version, skip, bindSocketOperation } = signingOf(signing);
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
	return (name, body, call) => {
		const common = { name, key, ttlSeconds, nonce: true } as const;
		// A bound socket token also carries the subscribe message's operation.
		const subject = !call?.ws
			? { body }
			: bindSocketOperation
				? { ws: true as const, operation: operationOf(body) }
				: { ws: true as const };
		// Version 1 never binds: `bindSocketOperation` needs version 2.
		if (version === 1) {
			return signSubgraphToken({
				...common,
				...(call?.ws ? { ws: true as const } : { body }),
			});
		}
		// A v2 token covers the call's headers (a socket's: its upgrade's); a
		// bound socket without them still carries its operation.
		return signSubgraphToken(
			call?.headers
				? {
						...common,
						...subject,
						coverHeaders: signedNames(call.headers, skip),
						headers: call.headers,
					}
				: { ...common, ...subject, coverHeaders: [] },
		);
	};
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
				await sign(subgraph, body, {
					ws: transport === 'ws',
					headers: transport === 'ws' ? upgradeHeaders(headers) : headers,
				}),
			);
		},
	};
}
