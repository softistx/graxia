import { GraxiaConfigError } from '@softistx/graxia';
import type { SubgraphTokenRefusalCode } from './codes';
import { BASE64URL, fromBase64Url } from './encoding';
import { decodeNames, type HeaderSource } from './headers';
import { hmacKey, listKeys, type SubgraphKey, type SubgraphKeys } from './keys';
import {
	assertName,
	type SubgraphTokenSubject,
	signedBytes,
	TOKEN_VERSION,
	TOKEN_VERSION_2,
	type TokenVersion,
} from './payload';

/** The clock difference tolerated between the router and a subgraph, in seconds. */
export const DEFAULT_SKEW_SECONDS = 5;

/** The longest life a token may claim when `maxTtlSeconds` is not given, in seconds. */
export const DEFAULT_MAX_TTL_SECONDS = 300;

/**
 * The longest token read; a longer one is refused before any work. A v2
 * token with 32 names of 128 characters is the longest honest one: its
 * header segment is 5 503 characters of base64url, a key id of 128
 * characters is 171, the nonce 64, the expiry 12, the signature 43 and the
 * dots and the version 10, 5 803 in all.
 */
export const MAX_TOKEN_LENGTH = 6144;

const decoder = new TextDecoder('utf-8', { fatal: true });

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
			/** 1 when the token signs the body only, 2 when it signs headers too. */
			version: TokenVersion;
			/** The header names a v2 token covers (lower case, sorted); empty for v1. */
			headers: string[];
	  }
	| {
			ok: false;
			code: SubgraphTokenRefusalCode;
			/** Why, for the subgraph's logs; not meant for the caller. */
			reason: string;
	  };

const invalid = (reason: string): SubgraphTokenVerdict => ({
	ok: false,
	code: 'SUBGRAPH_TOKEN_INVALID',
	reason,
});

interface Parsed {
	version: TokenVersion;
	/** The covered names of a v2 token; empty for v1. */
	headers: readonly string[];
	kid: string;
	exp: number;
	nonce: string | undefined;
	signature: Uint8Array<ArrayBuffer>;
}

/** The segments of a token, or why it cannot be read. */
function parseToken(token: unknown): Parsed | string {
	if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) {
		return `the token is not a string of at most ${MAX_TOKEN_LENGTH} characters`;
	}
	const parts = token.split('.');
	if (parts.length < 4 || parts.length > 6) {
		return 'the token does not have 4, 5 or 6 segments';
	}
	const [version, kidPart, expPart] = parts as [string, string, string];
	if (version !== TOKEN_VERSION && version !== TOKEN_VERSION_2) {
		return 'the token version is not v1 or v2';
	}
	const v2 = version === TOKEN_VERSION_2;
	// v1: 4 or 5 segments; v2 carries the header list too: 5 or 6.
	const base = v2 ? 5 : 4;
	if (parts.length !== base && parts.length !== base + 1) {
		return `the token does not have ${base} or ${base + 1} segments`;
	}
	const kidBytes = fromBase64Url(kidPart);
	let kid: string | undefined;
	try {
		kid = kidBytes && decoder.decode(kidBytes);
	} catch {
		kid = undefined;
	}
	if (!kid) return 'the key id is not base64url text';
	if (!/^[0-9]{1,12}$/.test(expPart)) return 'the expiry is not unix seconds';
	const hasNonce = parts.length === base + 1;
	const nonce = hasNonce ? parts[3] : undefined;
	let headers: readonly string[] = [];
	if (v2) {
		const names = decodeNames(parts[hasNonce ? 4 : 3] as string);
		if (typeof names === 'string') return names;
		headers = names;
	}
	if (nonce !== undefined && (nonce.length > 64 || !BASE64URL.test(nonce))) {
		return 'the nonce is not base64url';
	}
	const signature = fromBase64Url(parts[parts.length - 1] as string);
	if (signature?.byteLength !== 32) {
		return 'the signature is not 32 bytes of base64url';
	}
	return {
		version: v2 ? 2 : 1,
		headers,
		kid,
		exp: Number(expPart),
		nonce,
		signature,
	};
}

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
	const { kid, exp, nonce, signature, version } = parsed;
	const matches = await crypto.subtle.verify(
		'HMAC',
		await hmacKey(key),
		signature,
		await signedBytes(
			{
				kid,
				name,
				exp,
				nonce,
				headers: version === 2 ? parsed.headers : undefined,
			},
			subject,
			headers,
		),
	);
	if (!matches) {
		return invalid(
			version === 2
				? 'the signature does not match: the body, a covered header, the subgraph name or the secret differs from what was signed'
				: 'the signature does not match: the body, the subgraph name or the secret differs from what was signed',
		);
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
