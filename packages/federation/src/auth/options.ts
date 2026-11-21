import { GraxiaConfigError, type KeyValueCache } from '@softistx/graxia';
import { listKeys, type SubgraphKey, type SubgraphKeys } from '../token/keys';
import { assertName } from '../token/payload';
import { DEFAULT_MAX_TTL_SECONDS, DEFAULT_SKEW_SECONDS } from '../token/verify';

/** The largest body `subgraphAuth` hashes when `maxBodyBytes` is not given: core's default body limit. */
export const DEFAULT_MAX_BODY_BYTES = 1_048_576;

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
	/** The largest body hashed, in bytes; a larger signed body is refused. 1 MiB by default: keep it at the instance's `limits.bodyBytes`. */
	maxBodyBytes?: number | undefined;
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
	nonces: KeyValueCache | undefined;
	maxBodyBytes: number;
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
	const {
		protect = 'all',
		skewSeconds = DEFAULT_SKEW_SECONDS,
		maxTtlSeconds = DEFAULT_MAX_TTL_SECONDS,
		maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
	} = options;
	assertName(options.name);
	if (protect !== 'all' && protect !== 'federation') {
		throw new GraxiaConfigError(
			`subgraphAuth: "protect" is 'all' or 'federation', not ${JSON.stringify(protect)}.`,
		);
	}
	if (!Number.isFinite(skewSeconds) || skewSeconds < 0) {
		throw new GraxiaConfigError(
			'subgraphAuth: "skewSeconds" must be zero or a positive number of seconds.',
		);
	}
	if (!Number.isFinite(maxTtlSeconds) || maxTtlSeconds <= 0) {
		throw new GraxiaConfigError(
			'subgraphAuth: "maxTtlSeconds" must be a positive number of seconds.',
		);
	}
	if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
		throw new GraxiaConfigError(
			'subgraphAuth: "maxBodyBytes" must be a positive whole number of bytes.',
		);
	}
	return {
		name: options.name,
		keys: listKeys(options.keys),
		protect,
		skewSeconds,
		maxTtlSeconds,
		nonces: options.nonces,
		maxBodyBytes,
		now: options.now ?? Date.now,
	};
}
