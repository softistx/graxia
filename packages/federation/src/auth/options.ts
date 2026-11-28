import { GraxiaConfigError, type KeyValueCache } from '@softistx/graxia';
import type { FederationErrorCode } from '../token/codes';
import { canonicalNames } from '../token/headers';
import { listKeys, type SubgraphKey, type SubgraphKeys } from '../token/keys';
import { assertName } from '../token/payload';
import { resolveWindow } from '../token/verify';

/** The largest body `subgraphAuth` hashes when `maxBodyBytes` is not given: core's default body limit. */
export const DEFAULT_MAX_BODY_BYTES = 1_048_576;

/** The longest age, in seconds, whose milliseconds still fit a timer (2 147 483 647 ms). */
export const MAX_CONNECTION_AGE_SECONDS = 2_147_483;

/** What `onRefused` receives. */
export interface RefusedCall {
	code: FederationErrorCode;
	/** Why it was refused, escaped for a log line. */
	reason: string;
	request: Request;
}

/** Options of `subgraphAuth`. */
export interface SubgraphAuthOptions {
	/** This subgraph's name, as the router knows it: a token signed for another subgraph is refused. */
	name: string;
	/**
	 * The keys accepted, picked by the token's key id: a key set
	 * (`{ current, previous }`) or a list (`[current, previous]`). Two keys let
	 * the router move to a new one with no refused request.
	 */
	keys: SubgraphKeys;
	/**
	 * What an unsigned request may do. `'all'` (default): nothing, every
	 * unsigned request is refused. `'federation'`: anything but `_entities`
	 * and `_service`, for a subgraph that is also a public API.
	 */
	protect?: 'all' | 'federation' | undefined;
	/** Seconds a token stays accepted past its expiry. 5 by default. */
	skewSeconds?: number | undefined;
	/**
	 * The longest life a token may still have, in seconds: a token that
	 * expires later than this (past the skew) is refused as invalid. 300 by
	 * default.
	 */
	maxTtlSeconds?: number | undefined;
	/**
	 * A cache that remembers each token's nonce until the token expires, so a
	 * token is accepted once. With it, a token without a nonce is refused: the
	 * router signs with `nonce: true`. Share it (`redisCache()`) when the
	 * subgraph runs in several processes.
	 */
	nonces?: KeyValueCache | undefined;
	/**
	 * The longest a WebSocket or a server-sent-events subscription opened with
	 * a router token stays open, in seconds from `connection_init` (a
	 * stream: from when it opens). A socket then closes with 4403; a stream
	 * ends with a last `next` event whose error has the code
	 * `SUBGRAPH_TOKEN_EXPIRED`, then `complete`. The token's own expiry only
	 * gates the acceptance of the connection, it does not shorten it.
	 * `maxTtlSeconds` by default.
	 * A whole number from 1 to 2 147 483.
	 */
	maxConnectionAgeSeconds?: number | undefined;
	/**
	 * Headers that, when the request carries one, the token must cover: a v1
	 * token (it covers none) or a v2 token that does not name it is refused
	 * with `SUBGRAPH_TOKEN_INVALID`, so a captured call cannot be replayed with
	 * a forged `authorization` or `x-user-id`. Names in any case, at most 32.
	 * None by default. A WebSocket is checked the same way against the headers
	 * of its upgrade request (the token travels in `connection_init`).
	 */
	signedHeaders?: readonly string[] | undefined;
	/**
	 * The oldest token version accepted: 1 (default) takes v1 and v2 tokens,
	 * 2 refuses a v1 token (WebSockets included). Set 2 once every router signs
	 * v2 (`signing.version`, 2 by default in the router).
	 */
	minTokenVersion?: 1 | 2 | undefined;
	/**
	 * Takes a socket only when its token is bound to one operation (a v3
	 * token, signed by a router with `signing.bindSocketOperation`): a socket
	 * with a v1 or v2 token is closed with 4401 at `connection_init`. Off by
	 * default, so a router that does not bind yet keeps working; a v3 token is
	 * enforced either way (its one operation, once). Turn it on once every
	 * router binds; a later minor makes it the default.
	 */
	requireBoundSockets?: boolean | undefined;
	/** The largest body hashed, in bytes; a larger signed body is refused. 1 MiB by default: keep it at the instance's `limits.bodyBytes`. */
	maxBodyBytes?: number | undefined;
	/**
	 * Called for each refused call, with the refusal's `code`, the `reason` for
	 * the subgraph's logs (the verifier's, with control and non-ASCII
	 * characters escaped and cut at 200 characters) and the `request`. Never
	 * sent to the caller. A callback that throws or rejects is ignored: the
	 * refusal is answered as usual. Not called for an event stream that ends
	 * at its age limit.
	 */
	onRefused?: ((refusal: RefusedCall) => void | Promise<void>) | undefined;
	/** The clock, in milliseconds. `Date.now` by default. */
	now?: (() => number) | undefined;
}

/** The options with their defaults applied and checked. */
export interface ResolvedSubgraphAuth {
	name: string;
	keys: readonly SubgraphKey[];
	protect: 'all' | 'federation';
	skewSeconds: number;
	maxTtlSeconds: number;
	maxConnectionAgeSeconds: number;
	nonces: KeyValueCache | undefined;
	maxBodyBytes: number;
	signedHeaders: readonly string[];
	minTokenVersion: 1 | 2;
	requireBoundSockets: boolean;
	onRefused: SubgraphAuthOptions['onRefused'];
	now: () => number;
}

/** @throws {GraxiaConfigError} naming the option that is wrong. */
export function resolveSubgraphAuth(
	options: SubgraphAuthOptions,
): ResolvedSubgraphAuth {
	if (typeof options !== 'object' || options === null) {
		throw new GraxiaConfigError(
			'subgraphAuth needs its options: subgraphAuth({ name, keys }).',
		);
	}
	const { protect = 'all', maxBodyBytes = DEFAULT_MAX_BODY_BYTES } = options;
	assertName(options.name);
	const signedHeaders =
		options.signedHeaders === undefined
			? []
			: canonicalNames(options.signedHeaders, 'subgraphAuth: "signedHeaders"');
	const { minTokenVersion = 1 } = options;
	if (minTokenVersion !== 1 && minTokenVersion !== 2) {
		throw new GraxiaConfigError(
			`subgraphAuth: "minTokenVersion" is 1 or 2, not ${JSON.stringify(minTokenVersion)}.`,
		);
	}
	const { requireBoundSockets = false } = options;
	if (typeof requireBoundSockets !== 'boolean') {
		throw new GraxiaConfigError(
			`subgraphAuth: "requireBoundSockets" is true or false, not ${JSON.stringify(requireBoundSockets)}.`,
		);
	}
	if (protect !== 'all' && protect !== 'federation') {
		throw new GraxiaConfigError(
			`subgraphAuth: "protect" is 'all' or 'federation', not ${JSON.stringify(protect)}.`,
		);
	}
	const { skewSeconds, maxTtlSeconds } = resolveWindow(options, 'subgraphAuth');
	if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
		throw new GraxiaConfigError(
			'subgraphAuth: "maxBodyBytes" must be a positive whole number of bytes.',
		);
	}
	const {
		maxConnectionAgeSeconds = Math.min(
			Math.ceil(maxTtlSeconds),
			MAX_CONNECTION_AGE_SECONDS,
		),
	} = options;
	if (
		!Number.isInteger(maxConnectionAgeSeconds) ||
		maxConnectionAgeSeconds <= 0 ||
		maxConnectionAgeSeconds > MAX_CONNECTION_AGE_SECONDS
	) {
		throw new GraxiaConfigError(
			`subgraphAuth: "maxConnectionAgeSeconds" must be a whole number of seconds from 1 to ${MAX_CONNECTION_AGE_SECONDS}, such as 300.`,
		);
	}
	return {
		name: options.name,
		keys: listKeys(options.keys),
		protect,
		skewSeconds,
		maxTtlSeconds,
		maxConnectionAgeSeconds,
		nonces: options.nonces,
		maxBodyBytes,
		signedHeaders,
		minTokenVersion,
		requireBoundSockets,
		onRefused: options.onRefused,
		now: options.now ?? Date.now,
	};
}
