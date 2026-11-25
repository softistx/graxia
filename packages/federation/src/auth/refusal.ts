import {
	type ErrorHttp,
	exposedError,
	type GraxiaError,
} from '@softistx/graxia';
import type { FederationErrorCode } from '../token/codes';
import { SUBGRAPH_TOKEN_HEADER, SUBGRAPH_TOKEN_PARAM } from '../token/payload';

/** Why a call is refused: its code, and a fix that replaces the code's own. */
export interface Refusal {
	code: FederationErrorCode;
	fix?: string;
	/** Why, for the subgraph's logs through `onRefused`; never sent to the caller. */
	reason: string;
}

const MAX_REASON_LENGTH = 200;

/** A reason made safe to log: control, non-ASCII and backslash characters escaped as `\u{…}`, cut at 200 characters. */
export function escapeReason(reason: string): string {
	const escaped = reason.replace(
		/[^\x20-\x7e]|\\/gu,
		(char) => `\\u{${char.codePointAt(0)?.toString(16)}}`,
	);
	return escaped.length > MAX_REASON_LENGTH
		? `${escaped.slice(0, MAX_REASON_LENGTH)}…`
		: escaped;
}

const TEXT: Record<FederationErrorCode, { message: string; fix: string }> = {
	SUBGRAPH_TOKEN_REQUIRED: {
		message: 'This subgraph answers calls signed by its router only.',
		fix: `Query the router instead of the subgraph; a router signs each call with signSubgraphToken and sends the token in the ${SUBGRAPH_TOKEN_HEADER} header (over a WebSocket, as ${SUBGRAPH_TOKEN_PARAM} in the connection_init payload).`,
	},
	SUBGRAPH_TOKEN_INVALID: {
		message: 'The subgraph token is not valid.',
		fix: 'Sign the exact body sent, with the name this subgraph gives subgraphAuth and a key whose kid it accepts, and send each token once.',
	},
	SUBGRAPH_TOKEN_EXPIRED: {
		message: 'The subgraph token has expired.',
		fix: 'Sign a new token for each call, and keep the clocks of the router and the subgraph within the skew (5 seconds by default).',
	},
};

/**
 * The headers of a 401: never cached, and the challenge RFC 9110 asks a 401
 * to carry. `GraxiaSubgraph` names this scheme; it takes no parameter.
 */
const NO_STORE = {
	'cache-control': 'no-store',
	'www-authenticate': 'GraxiaSubgraph',
};

/** The refusal as an error graxia answers with a 401, on every transport. */
export function refusalError({
	code,
	fix,
}: Omit<Refusal, 'reason'>): GraxiaError {
	return exposedError(code, TEXT[code].message, {
		fix: fix ?? TEXT[code].fix,
		extensions: {
			http: { status: 401, headers: NO_STORE } satisfies ErrorHttp,
		},
	});
}

/** The refusal as the 401 `onRequest` answers before anything is read from the request. */
export function refusalResponse(
	request: Request,
	refusal: Omit<Refusal, 'reason'>,
): Response {
	const { code } = refusal;
	const spec = (request.headers.get('accept') ?? '').includes(
		'application/graphql-response+json',
	);
	const body = {
		errors: [
			{
				message: TEXT[code].message,
				extensions: { code, fix: refusal.fix ?? TEXT[code].fix },
			},
		],
	};
	return new Response(JSON.stringify(body), {
		status: 401,
		headers: {
			...NO_STORE,
			'content-type': `${spec ? 'application/graphql-response+json' : 'application/json'}; charset=utf-8`,
		},
	});
}
