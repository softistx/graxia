import type { SubgraphTokenRefusalCode } from './codes';
import { BASE64URL, fromBase64Url } from './encoding';
import { hmacKey, listKeys, type SubgraphKeys } from './keys';
import {
	assertName,
	type SubgraphTokenSubject,
	signedBytes,
	TOKEN_VERSION,
} from './payload';

/** The clock difference tolerated between the router and a subgraph, in seconds. */
export const DEFAULT_SKEW_SECONDS = 5;

/** The longest token read; a longer one is refused before any work. */
const MAX_TOKEN_LENGTH = 512;

const decoder = new TextDecoder('utf-8', { fatal: true });

/** Options of {@link verifySubgraphToken}. */
export type VerifySubgraphTokenOptions = SubgraphTokenSubject & {
	/** This subgraph's name: a token signed for another subgraph is refused. */
	name: string;
	/** The keys accepted, picked by the token's key id: a key set (`current` and `previous`) or a list. */
	keys: SubgraphKeys;
	/** Seconds a token stays accepted past its expiry. 5 by default. */
	skewSeconds?: number | undefined;
	/** The clock, in milliseconds. `Date.now` by default. */
	now?: (() => number) | undefined;
};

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
	kid: string;
	exp: number;
	nonce: string | undefined;
	signature: Uint8Array<ArrayBuffer>;
}

/** The segments of a token, or why it cannot be read. */
function parseToken(token: unknown): Parsed | string {
	if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) {
		return 'the token is not a string of at most 512 characters';
	}
	const parts = token.split('.');
	if (parts.length !== 4 && parts.length !== 5) {
		return 'the token does not have 4 or 5 segments';
	}
	const [version, kidPart, expPart] = parts as [string, string, string];
	if (version !== TOKEN_VERSION) return 'the token version is not v1';
	const kidBytes = fromBase64Url(kidPart);
	let kid: string | undefined;
	try {
		kid = kidBytes && decoder.decode(kidBytes);
	} catch {
		kid = undefined;
	}
	if (!kid) return 'the key id is not base64url text';
	if (!/^[0-9]{1,12}$/.test(expPart)) return 'the expiry is not unix seconds';
	const nonce = parts.length === 5 ? parts[3] : undefined;
	if (nonce !== undefined && (nonce.length > 64 || !BASE64URL.test(nonce))) {
		return 'the nonce is not base64url';
	}
	const signature = fromBase64Url(parts[parts.length - 1] as string);
	if (signature?.byteLength !== 32) {
		return 'the signature is not 32 bytes of base64url';
	}
	return { kid, exp: Number(expPart), nonce, signature };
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
 * not one line.
 */
export async function verifySubgraphToken(
	token: unknown,
	options: VerifySubgraphTokenOptions,
): Promise<SubgraphTokenVerdict> {
	const { name, skewSeconds = DEFAULT_SKEW_SECONDS } = options;
	assertName(name);
	const keys = listKeys(options.keys);
	const parsed = parseToken(token);
	if (typeof parsed === 'string') return invalid(parsed);
	const { kid, exp, nonce, signature } = parsed;
	const key = keys.find((candidate) => candidate.kid === kid);
	if (!key) return invalid(`no key has the kid "${kid}"`);
	const subject: SubgraphTokenSubject =
		options.ws === true ? { ws: true } : { body: options.body };
	const matches = await crypto.subtle.verify(
		'HMAC',
		await hmacKey(key),
		signature,
		await signedBytes({ kid, name, exp, nonce }, subject),
	);
	if (!matches) {
		return invalid(
			'the signature does not match: the body, the subgraph name or the secret differs from what was signed',
		);
	}
	const now = Math.floor((options.now ?? Date.now)() / 1000);
	if (now > exp + Math.max(0, skewSeconds)) {
		return {
			ok: false,
			code: 'SUBGRAPH_TOKEN_EXPIRED',
			reason: `the token expired ${now - exp} s ago`,
		};
	}
	return { ok: true, kid, exp, ...(nonce === undefined ? {} : { nonce }) };
}
