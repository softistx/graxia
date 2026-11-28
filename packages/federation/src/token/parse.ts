import { BASE64URL, fromBase64Url } from './encoding';
import { decodeNames } from './headers';
import {
	TOKEN_VERSION,
	TOKEN_VERSION_2,
	TOKEN_VERSION_3,
	type TokenVersion,
} from './payload';

/**
 * The longest token read; a longer one is refused before any work. A v2
 * token with 32 names of 128 characters is the longest honest one: its
 * header segment is 5 503 characters of base64url, a key id of 128
 * characters is 171, the nonce 64, the expiry 12, the signature 43 and the
 * dots and the version 10, 5 803 in all. A v3 token adds its 43-character
 * operation digest and a dot: 5 847.
 */
export const MAX_TOKEN_LENGTH = 6144;

const decoder = new TextDecoder('utf-8', { fatal: true });

/** A SHA-256 as base64url without padding. */
const DIGEST = /^[A-Za-z0-9_-]{43}$/;

const VERSIONS = new Map<string, TokenVersion>([
	[TOKEN_VERSION, 1],
	[TOKEN_VERSION_2, 2],
	[TOKEN_VERSION_3, 3],
]);

/** What a token's segments say. */
export interface Parsed {
	version: TokenVersion;
	/** The covered names of a v2 or v3 token; empty for v1. */
	headers: readonly string[];
	/** The operation digest of a v3 token. */
	operation: string | undefined;
	kid: string;
	exp: number;
	nonce: string | undefined;
	signature: Uint8Array<ArrayBuffer>;
}

/** The segments of a token, or why it cannot be read. */
export function parseToken(token: unknown): Parsed | string {
	if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) {
		return `the token is not a string of at most ${MAX_TOKEN_LENGTH} characters`;
	}
	const parts = token.split('.');
	if (parts.length < 4 || parts.length > 7) {
		return 'the token does not have 4 to 7 segments';
	}
	const [versionPart, kidPart, expPart] = parts as [string, string, string];
	const version = VERSIONS.get(versionPart);
	if (version === undefined) return 'the token version is not v1, v2 or v3';
	// v1: 4 or 5 segments; v2 carries the header list too: 5 or 6; v3 the operation digest as well: 6 or 7.
	const base = version + 3;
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
	let operation: string | undefined;
	if (version >= 2) {
		const names = decodeNames(parts[hasNonce ? 4 : 3] as string);
		if (typeof names === 'string') return names;
		headers = names;
	}
	if (version === 3) {
		operation = parts[hasNonce ? 5 : 4] as string;
		if (!DIGEST.test(operation)) {
			return 'the operation digest is not 43 characters of base64url';
		}
	}
	if (nonce !== undefined && (nonce.length > 64 || !BASE64URL.test(nonce))) {
		return 'the nonce is not base64url';
	}
	const signature = fromBase64Url(parts[parts.length - 1] as string);
	if (signature?.byteLength !== 32) {
		return 'the signature is not 32 bytes of base64url';
	}
	return {
		version,
		headers,
		operation,
		kid,
		exp: Number(expPart),
		nonce,
		signature,
	};
}
