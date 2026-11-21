import { GraxiaConfigError } from '@softistx/graxia';
import { BASE64URL, toBase64Url, toBytes } from './encoding';
import { hmacKey, type SubgraphKey, type SubgraphKeySet } from './keys';
import {
	assertName,
	type SubgraphTokenSubject,
	signedBytes,
	TOKEN_VERSION,
} from './payload';

/** How long a token lives when `ttlSeconds` is not given. */
export const DEFAULT_TOKEN_TTL_SECONDS = 30;

/** Options of {@link signSubgraphToken}. */
export type SignSubgraphTokenOptions = SubgraphTokenSubject & {
	/** The subgraph the call goes to, as the subgraph names itself in `subgraphAuth({ name })`. */
	name: string;
	/** The key to sign with; of a key set, `current`. */
	key: SubgraphKey | SubgraphKeySet;
	/** Seconds until the token expires. 30 by default. */
	ttlSeconds?: number | undefined;
	/**
	 * Adds a single-use value to the token, for a subgraph that keeps a nonce
	 * cache: `true` draws 16 random bytes, a string (base64url alphabet, up to
	 * 64 characters) is used as is. Off by default.
	 */
	nonce?: boolean | string | undefined;
	/** The clock, in milliseconds. `Date.now` by default. */
	now?: (() => number) | undefined;
};

function nonceOf(option: boolean | string | undefined): string | undefined {
	if (option === undefined || option === false) return undefined;
	if (option === true) {
		return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
	}
	if (
		typeof option !== 'string' ||
		option.length > 64 ||
		!BASE64URL.test(option)
	) {
		throw new GraxiaConfigError(
			'A token "nonce" is true, or 1 to 64 characters of the base64url alphabet (A-Z, a-z, 0-9, "-", "_").',
		);
	}
	return option;
}

/**
 * Signs one call from the router to a subgraph. The token is
 * `v1.<kid>.<exp>.<sig>`, or `v1.<kid>.<exp>.<nonce>.<sig>` with a nonce:
 * the key id and the signature are base64url, `exp` is in unix seconds, and
 * the signature is an HMAC-SHA256 over the key id, the subgraph name, the
 * expiry and the SHA-256 of the body. Send it in the
 * `x-graxia-subgraph-token` header, with the body exactly as signed.
 *
 * A WebSocket has no body when it opens: sign `{ ws: true }` and send the
 * token as `graxiaSubgraphToken` in the `connection_init` payload.
 *
 * @example
 * const body = JSON.stringify({ query: '{ _service { sdl } }' });
 * const token = await signSubgraphToken({ name: 'products', key, body });
 * await fetch(url, {
 *   method: 'POST',
 *   headers: { 'content-type': 'application/json', [SUBGRAPH_TOKEN_HEADER]: token },
 *   body,
 * });
 * @throws {GraxiaConfigError} on a name or a key id that is not one line, a
 * secret under 32 bytes, a `ttlSeconds` that is not a positive number, or a
 * nonce outside the base64url alphabet.
 */
export async function signSubgraphToken(
	options: SignSubgraphTokenOptions,
): Promise<string> {
	const { name, ttlSeconds = DEFAULT_TOKEN_TTL_SECONDS } = options;
	assertName(name);
	if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
		throw new GraxiaConfigError(
			'"ttlSeconds" must be a positive number of seconds, such as 30.',
		);
	}
	const key = 'current' in options.key ? options.key.current : options.key;
	const secret = await hmacKey(key);
	const now = (options.now ?? Date.now)();
	const exp = Math.floor(now / 1000) + Math.ceil(ttlSeconds);
	const nonce = nonceOf(options.nonce);
	const subject: SubgraphTokenSubject =
		options.ws === true ? { ws: true } : { body: options.body };
	const signature = await crypto.subtle.sign(
		'HMAC',
		secret,
		await signedBytes({ kid: key.kid, name, exp, nonce }, subject),
	);
	return [
		TOKEN_VERSION,
		toBase64Url(toBytes(key.kid)),
		String(exp),
		...(nonce === undefined ? [] : [nonce]),
		toBase64Url(new Uint8Array(signature)),
	].join('.');
}
