import { GraxiaConfigError } from '@softistx/graxia';
import type { SubgraphTokenRefusalCode } from './codes';
import { type HeaderSource, UNREADABLE_HEADERS } from './headers';
import { hmacKey, listKeys, type SubgraphKey, type SubgraphKeys } from './keys';
import { type Parsed, parseToken } from './parse';
import {
	assertName,
	type SubgraphTokenSubject,
	signedBytes,
	type TokenVersion,
} from './payload';

/** The clock difference tolerated between the router and a subgraph, in seconds. */
export const DEFAULT_SKEW_SECONDS = 5;

/** The longest life a token may claim when `maxTtlSeconds` is not given, in seconds. */
export const DEFAULT_MAX_TTL_SECONDS = 300;

/** Options of {@link verifySubgraphToken}. */
export type VerifySubgraphTokenOptions = SubgraphTokenSubject & {
	/** This subgraph's name: a token signed for another subgraph is refused. */
	name: string;
	/** The keys accepted, picked by the token's key id: a key set (`current` and `previous`) or a list. */
	keys: SubgraphKeys;
	/** Seconds a token stays accepted past its expiry. 5 by default. */
	skewSeconds?: number | undefined;
	/**
	 * The longest life a token may still have, in seconds: one whose expiry is
	 * further away (past the skew) is refused as invalid, so a signer cannot
	 * mint a token that lasts for days. 300 by default.
	 */
	maxTtlSeconds?: number | undefined;
	/** The clock, in milliseconds. `Date.now` by default. */
	now?: (() => number) | undefined;
	/**
	 * The headers of the request, read for a v2 token: the values of the
	 * names it covers are checked against its signature. Without it a v2
	 * token that covers a header the request has cannot verify.
	 */
	headers?: HeaderSource | undefined;
};

/** The time bounds of a check, validated. */
export interface TokenWindow {
	skewSeconds: number;
	maxTtlSeconds: number;
}

/**
 * The skew and the longest life of a token, defaults applied and checked: the
 * one place their bounds and messages live. `owner` names the caller in the
 * message (`subgraphAuth`), which then starts with it.
 *
 * @throws {GraxiaConfigError} on a skew or a longest life that is not a number in range.
 */
export function resolveWindow(
	options: {
		skewSeconds?: number | undefined;
		maxTtlSeconds?: number | undefined;
	},
	owner?: string,
): TokenWindow {
	const by = owner === undefined ? '' : `${owner}: `;
	const {
		skewSeconds = DEFAULT_SKEW_SECONDS,
		maxTtlSeconds = DEFAULT_MAX_TTL_SECONDS,
	} = options;
	if (!Number.isFinite(skewSeconds) || skewSeconds < 0) {
		throw new GraxiaConfigError(
			`${by}"skewSeconds" must be zero or a positive number of seconds, such as 5.`,
		);
	}
	if (!Number.isFinite(maxTtlSeconds) || maxTtlSeconds <= 0) {
		throw new GraxiaConfigError(
			`${by}"maxTtlSeconds" must be a positive number of seconds, such as 300.`,
		);
	}
	return { skewSeconds, maxTtlSeconds };
}

/** What {@link verifySubgraphToken} found. */
export type SubgraphTokenVerdict =
	| {
			ok: true;
			/** The id of the key that signed the token. */
			kid: string;
			/** The token's expiry, in unix seconds. */
			exp: number;
			/** The token's single-use value, when it has one. */
			nonce?: string;
			/** 1 when the token signs the body only, 2 when it signs headers too, 3 when a WebSocket token is bound to one operation. */
			version: TokenVersion;
			/** The header names a v2 or v3 token covers (lower case, sorted); empty for v1. */
			headers: string[];
			/** The digest of the one operation a v3 token opens: compare it with `operationDigest(params)`. */
			operation?: string;
	  }
	| {
			ok: false;
			code: SubgraphTokenRefusalCode;
			/** Why, for the subgraph's logs; not meant for the caller. */
			reason: string;
	  };

const SIGNATURE_REASONS: Record<TokenVersion, string> = {
	1: 'the signature does not match: the body, the subgraph name or the secret differs from what was signed',
	2: 'the signature does not match: the body, a covered header, the subgraph name or the secret differs from what was signed',
	3: 'the signature does not match: a covered header, the operation, the subgraph name or the secret differs from what was signed',
};

const invalid = (reason: string): SubgraphTokenVerdict => ({
	ok: false,
	code: 'SUBGRAPH_TOKEN_INVALID',
	reason,
});

/** A token whose shape is right and whose key id names one of the keys. */
export interface OpenedToken {
	parsed: Parsed;
	key: SubgraphKey;
}

/**
 * Reads a token's segments and finds its key, without any hashing: what can
 * be refused before the body is read. A string is the reason it is refused.
 */
export function openToken(
	token: unknown,
	keys: readonly SubgraphKey[],
): OpenedToken | string {
	const parsed = parseToken(token);
	if (typeof parsed === 'string') return parsed;
	const key = keys.find((candidate) => candidate.kid === parsed.kid);
	if (!key) return `no key has the kid ${JSON.stringify(parsed.kid)}`;
	return { parsed, key };
}

/**
 * Checks an opened token's signature over the subject (and, for a v2 token,
 * over the covered headers of `headers`), then its expiry.
 */
export async function checkOpenedToken(
	{ parsed, key }: OpenedToken,
	name: string,
	subject: SubgraphTokenSubject,
	window: TokenWindow,
	clock: () => number,
	headers?: HeaderSource,
): Promise<SubgraphTokenVerdict> {
	const { kid, exp, nonce, signature, version, operation } = parsed;
	if (version === 3 && subject.ws !== true) {
		return invalid('a v3 token binds a WebSocket to one operation, not a body');
	}
	let bytes: Uint8Array<ArrayBuffer>;
	try {
		bytes = await signedBytes(
			{
				kid,
				name,
				exp,
				nonce,
				headers: version >= 2 ? parsed.headers : undefined,
				operation,
			},
			subject,
			headers,
		);
	} catch (error) {
		if (error instanceof Error && error.message === UNREADABLE_HEADERS) {
			return invalid(UNREADABLE_HEADERS);
		}
		throw error;
	}
	const matches = await crypto.subtle.verify(
		'HMAC',
		await hmacKey(key),
		signature,
		bytes,
	);
	if (!matches) {
		return invalid(SIGNATURE_REASONS[version]);
	}
	const now = Math.floor(clock() / 1000);
	if (now > exp + window.skewSeconds) {
		return {
			ok: false,
			code: 'SUBGRAPH_TOKEN_EXPIRED',
			reason: `the token expired ${now - exp} s ago`,
		};
	}
	if (exp > now + window.maxTtlSeconds + window.skewSeconds) {
		return invalid(
			`the token expires in ${exp - now} s, past the ${window.maxTtlSeconds} s a token may live (maxTtlSeconds)`,
		);
	}
	return {
		ok: true,
		kid,
		exp,
		...(nonce === undefined ? {} : { nonce }),
		version,
		headers: [...parsed.headers],
		...(operation === undefined ? {} : { operation }),
	};
}

/**
 * Checks a token made by `signSubgraphToken`: its shape, its key (by key
 * id, among `keys`), its signature over this subgraph's name and the body
 * given (compared in constant time by Web Crypto), then its expiry. Only a
 * token with a good signature is reported as expired. Never throws for a bad
 * token: the verdict says why.
 *
 * @example
 * const verdict = await verifySubgraphToken(request.headers.get(SUBGRAPH_TOKEN_HEADER), {
 *   name: 'products',
 *   keys: { current, previous },
 *   body: await request.clone().text(),
 * });
 * if (!verdict.ok) console.warn(verdict.code, verdict.reason);
 * @throws {GraxiaConfigError} on options that are wrong whatever the token:
 * no key, two keys with one key id, a secret under 32 bytes, a name that is
 * not one line, a `skewSeconds` or `maxTtlSeconds` out of range.
 */
export async function verifySubgraphToken(
	token: unknown,
	options: VerifySubgraphTokenOptions,
): Promise<SubgraphTokenVerdict> {
	assertName(options.name);
	const window = resolveWindow(options);
	const opened = openToken(token, listKeys(options.keys));
	if (typeof opened === 'string') return invalid(opened);
	const subject: SubgraphTokenSubject =
		options.ws === true ? { ws: true } : { body: options.body };
	return checkOpenedToken(
		opened,
		options.name,
		subject,
		window,
		options.now ?? Date.now,
		options.headers,
	);
}
