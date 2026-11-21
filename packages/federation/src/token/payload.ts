import { GraxiaConfigError } from '@softistx/graxia';
import { bodyHash, toBytes } from './encoding';
import { isOneLine } from './keys';

/** The token's version, its first segment. */
export const TOKEN_VERSION = 'v1';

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
}

/**
 * The bytes the signature covers: `v1`, the key id, the subgraph name, the
 * expiry and the body hash (or `ws`), one per line, then the nonce when the
 * token has one.
 */
export async function signedBytes(
	claims: TokenClaims,
	subject: SubgraphTokenSubject,
): Promise<Uint8Array<ArrayBuffer>> {
	const covered =
		subject.ws === true ? WS_SUBJECT : await bodyHash(subject.body);
	const lines = [
		TOKEN_VERSION,
		claims.kid,
		claims.name,
		String(claims.exp),
		covered,
	];
	if (claims.nonce !== undefined) lines.push(claims.nonce);
	return toBytes(lines.join('\n'));
}
