import { GraxiaConfigError } from '@softistx/graxia';
import { BASE64URL, toBase64Url, toBytes } from './encoding';
import {
	canonicalNames,
	encodeNames,
	type HeaderSource,
	UNREADABLE_HEADERS,
} from './headers';
import { hmacKey, type SubgraphKey, type SubgraphKeySet } from './keys';
import { type OperationParams, operationDigest } from './operation';
import {
	assertName,
	type SubgraphTokenSubject,
	signedBytes,
	TOKEN_VERSION,
	TOKEN_VERSION_2,
	TOKEN_VERSION_3,
} from './payload';

/** How long a token lives when `ttlSeconds` is not given. */
export const DEFAULT_TOKEN_TTL_SECONDS = 30;

/**
 * What the token is signed for: a body, or a WebSocket. Only a WebSocket
 * takes an `operation`: with `ws: true` and `coverHeaders`, it binds the token
 * to this one operation (the `subscribe` message's `query`, `operationName`
 * and `variables`), which makes it a v3 token
 * (`v3.<kid>.<exp>[.<nonce>].<hdrs>.<op>.<sig>`). A subgraph then opens the
 * socket for that operation only, and once.
 */
type Subject =
	| { body: string | Uint8Array; ws?: never; operation?: never }
	| { ws: true; body?: never; operation?: OperationParams | undefined };

/** The options every token takes. */
type CommonOptions = {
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

/**
 * What makes a token v1 or v2: without `coverHeaders` it is a v1 token (the
 * body only); with them it is a v2 token
 * (`v2.<kid>.<exp>[.<nonce>].<hdrs>.<sig>`) and the subgraph refuses a call
 * whose value of one of them differs, or that lacks one the token saw.
 */
type Coverage =
	| {
			/** Up to 32 names of at most 128 characters; any case, sorted and deduplicated in the token. */
			coverHeaders: readonly string[];
			/** The headers of the call, as sent: the values of `coverHeaders` are read here. */
			headers: HeaderSource;
	  }
	| {
			/** An empty list: a v2 token that covers no header. */
			coverHeaders: readonly [];
			headers?: HeaderSource | undefined;
	  }
	| {
			coverHeaders?: undefined;
			headers?: HeaderSource | undefined;
			/** An `operation` needs `coverHeaders` (an empty list is fine). */
			operation?: never;
	  };

/** Options of {@link signSubgraphToken}. */
export type SignSubgraphTokenOptions = CommonOptions & Subject & Coverage;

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

function versionOf(covered: unknown, operation: unknown): string {
	if (operation !== undefined) return TOKEN_VERSION_3;
	return covered === undefined ? TOKEN_VERSION : TOKEN_VERSION_2;
}

/**
 * Signs one call from the router to a subgraph. The token is
 * `v1.<kid>.<exp>.<sig>`, or `v1.<kid>.<exp>.<nonce>.<sig>` with a nonce
 * (with `coverHeaders`: `v2.<kid>.<exp>[.<nonce>].<hdrs>.<sig>`, the covered
 * names and the digest of their values signed too):
 * the key id and the signature are base64url, `exp` is in unix seconds, and
 * the signature is an HMAC-SHA256 over the key id, the subgraph name, the
 * expiry and the SHA-256 of the body. Send it in the
 * `x-graxia-subgraph-token` header, with the body exactly as signed.
 *
 * A WebSocket has no body when it opens: sign `{ ws: true }` and send the
 * token as `graxiaSubgraphToken` in the `connection_init` payload. Add
 * `operation` (and `coverHeaders`) to bind it to the one subscription it
 * opens.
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
 * secret under 32 bytes, a `ttlSeconds` that is not a positive number, a
 * nonce outside the base64url alphabet, a `coverHeaders` that is not up to
 * 32 header names (or has no `headers` to read them from), or an `operation`
 * without `ws: true` or without `coverHeaders`.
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
	const covered =
		options.coverHeaders === undefined
			? undefined
			: canonicalNames(options.coverHeaders, '"coverHeaders"');
	if (covered && covered.length > 0 && options.headers === undefined) {
		throw new GraxiaConfigError(
			'"coverHeaders" needs "headers": the values of the covered headers are read from them.',
		);
	}
	if (options.operation !== undefined && (!options.ws || !covered)) {
		throw new GraxiaConfigError(
			'An "operation" binds a WebSocket token: sign it with "ws: true" and "coverHeaders" (an empty list is fine).',
		);
	}
	const operation =
		options.operation === undefined
			? undefined
			: await operationDigest(options.operation);
	const bytes = await signedBytes(
		{ kid: key.kid, name, exp, nonce, headers: covered, operation },
		subject,
		options.headers,
	).catch((error: unknown) => {
		if (error instanceof Error && error.message === UNREADABLE_HEADERS) {
			throw new GraxiaConfigError(
				'"headers" cannot be read: a value or a name is not valid in an HTTP header.',
			);
		}
		throw error;
	});
	const signature = await crypto.subtle.sign('HMAC', secret, bytes);
	return [
		versionOf(covered, operation),
		toBase64Url(toBytes(key.kid)),
		String(exp),
		...(nonce === undefined ? [] : [nonce]),
		...(covered === undefined ? [] : [encodeNames(covered)]),
		...(operation === undefined ? [] : [operation]),
		toBase64Url(new Uint8Array(signature)),
	].join('.');
}
