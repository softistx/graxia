import { GraxiaConfigError } from '@softistx/graxia';
import { bodyHash, toBytes } from './encoding';
import { type HeaderSource, headerDigest } from './headers';
import { isOneLine } from './keys';

/** The version of a token that signs the body only, its first segment. */
export const TOKEN_VERSION = 'v1';

/** The version of a token that also signs the headers it names. */
export const TOKEN_VERSION_2 = 'v2';

/**
 * The version of a WebSocket token bound to one operation: it signs the
 * upgrade headers like v2 and the digest of the operation it opens.
 */
export const TOKEN_VERSION_3 = 'v3';

/** The version of a token: 1 signs the body, 2 the body and a list of headers, 3 a socket's headers and its one operation. */
export type TokenVersion = 1 | 2 | 3;

/** The header an HTTP call carries its token in. */
export const SUBGRAPH_TOKEN_HEADER = 'x-graxia-subgraph-token';

/** The key of the `connection_init` payload a WebSocket carries its token in. */
export const SUBGRAPH_TOKEN_PARAM = 'graxiaSubgraphToken';

/** What a WebSocket token signs in place of a body hash. */
const WS_SUBJECT = 'ws';

/**
 * What a token covers: the exact bytes of an HTTP body, or a WebSocket
 * connection (`ws: true`), which has no body when it opens.
 */
export type SubgraphTokenSubject =
	| { body: string | Uint8Array; ws?: never }
	| { ws: true; body?: never };

/** @throws {GraxiaConfigError} when the subgraph name cannot be signed. */
export function assertName(name: unknown): asserts name is string {
	if (!isOneLine(name, 256)) {
		throw new GraxiaConfigError(
			'The subgraph "name" must be one line of 1 to 256 characters: the name the router knows the subgraph by.',
		);
	}
}

/** What a token says, besides its signature. */
export interface TokenClaims {
	kid: string;
	name: string;
	/** Expiry, in unix seconds. */
	exp: number;
	nonce: string | undefined;
	/** The covered header names (canonical), for a v2 or v3 token; `undefined` for v1. */
	headers?: readonly string[] | undefined;
	/** The digest of the one operation a v3 socket token opens (see `operationDigest`); needs `headers` and a `ws` subject. */
	operation?: string | undefined;
}

function versionLine({ headers, operation }: TokenClaims): string {
	if (operation !== undefined) return TOKEN_VERSION_3;
	return headers === undefined ? TOKEN_VERSION : TOKEN_VERSION_2;
}

/**
 * The bytes the signature covers: `v1`, the key id, the subgraph name, the
 * expiry and the body hash (or `ws`), one per line, then the nonce when the
 * token has one. A v2 token (`claims.headers` set) starts with `v2` and ends
 * with two more lines: the covered names joined by commas and the digest of
 * their values in `source`. A v3 token (`claims.operation` set, a `ws`
 * subject) starts with `v3` and adds one last line, the operation digest.
 */
export async function signedBytes(
	claims: TokenClaims,
	subject: SubgraphTokenSubject,
	source?: HeaderSource,
): Promise<Uint8Array<ArrayBuffer>> {
	const covered =
		subject.ws === true ? WS_SUBJECT : await bodyHash(subject.body);
	const lines = [
		versionLine(claims),
		claims.kid,
		claims.name,
		String(claims.exp),
		covered,
	];
	if (claims.nonce !== undefined) lines.push(claims.nonce);
	// A v2 token also signs its list of names and the digest of their values.
	if (claims.headers !== undefined) {
		lines.push(
			claims.headers.join(','),
			await headerDigest(claims.headers, source),
		);
	}
	if (claims.operation !== undefined) lines.push(claims.operation);
	return toBytes(lines.join('\n'));
}
