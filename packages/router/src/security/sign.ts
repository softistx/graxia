import { GraxiaConfigError } from '@softistx/graxia';
import {
	assertSigningKey,
	isHeaderName,
	MAX_COVERED_HEADERS,
	MAX_HEADER_NAME_LENGTH,
	type OperationParams,
	SUBGRAPH_TOKEN_HEADER,
	type SubgraphKey,
	type SubgraphKeySet,
	signSubgraphToken,
} from '@softistx/graxia-federation/token';
import { upgradeHeaders } from '../executor/upgrade-headers';
import type { RouterPlugin } from '../plugins/types';
import { HOP_BY_HOP_HEADERS, type Propagation } from './propagate';

/** The `signing` option: how the router signs its calls when it has `keys`. */
export interface SigningOptions {
	/**
	 * How long a token stays valid, in seconds; 30 by default. A subgraph
	 * refuses a token that lives longer than its `maxTtlSeconds` (300 by default).
	 */
	ttlSeconds?: number;
	/**
	 * The token version: 2 (default) signs the headers of each call (all of
	 * them but the hop-by-hop ones, `host`, `content-length` and
	 * `accept-encoding`) with the body, so a captured call cannot be replayed
	 * with forged identity headers; 1 signs the body only, for a rollout
	 * where the subgraphs do not take v2 yet.
	 */
	version?: 1 | 2;
	/**
	 * Headers a v2 token leaves out of its coverage, such as `traceparent`,
	 * `x-request-id` or `x-forwarded-*` when a mesh or a proxy between the
	 * router and a subgraph rewrites them (a rewritten covered header makes
	 * the subgraph refuse every call). Any case, at most 32. None by default:
	 * a skipped header is one a forger can change on a captured call.
	 */
	skipHeaders?: readonly string[];
	/**
	 * Binds the token of a WebSocket upstream to the one subscription it opens
	 * (a v3 token: the digest of the query, operation name and variables), so
	 * a captured token opens nothing else. Needs `version: 2`. Off by default:
	 * a subgraph on an older `@softistx/graxia-federation` refuses a v3 token,
	 * so update the subgraphs first, then turn it on (and set
	 * `subgraphAuth({ requireBoundSockets: true })` on them). HTTP calls are
	 * unchanged.
	 */
	bindSocketOperation?: boolean;
}

/** What a call adds to the body it signs. */
export interface SignCall {
	/** A WebSocket: the token covers the connection, not a body. */
	ws?: boolean;
	/** The headers of the call: a v2 token covers them. */
	headers?: Headers;
}

/** The headers a v2 token never covers: the token itself and what a proxy or the transport rewrites. */
const UNSIGNED_HEADERS = new Set([
	SUBGRAPH_TOKEN_HEADER,
	'content-length',
	'host',
	'accept-encoding',
	...HOP_BY_HOP_HEADERS,
]);

/** The headers the router sets on its own calls, beside the ones `propagate` names. */
const BUILT_IN_HEADERS = [
	'content-type',
	'accept',
	'x-request-id',
	'traceparent',
];

/** The names of the headers a call sends that its token covers: all but the unsigned ones and `skip`. */
export function signedNames(
	headers: Headers,
	skip: ReadonlySet<string> = new Set(),
): string[] {
	const names = new Set<string>();
	for (const name of headers.keys()) {
		const lower = name.toLowerCase();
		if (!UNSIGNED_HEADERS.has(lower) && !skip.has(lower)) names.add(lower);
	}
	return [...names];
}

/** `signing.skipHeaders`, checked: lower case names. */
function skipOf(value: unknown): Set<string> {
	if (value === undefined) return new Set();
	if (!Array.isArray(value))
		throw new GraxiaConfigError(
			"signing.skipHeaders must be an array of header names, such as ['x-request-id'].",
		);
	const skip = new Set<string>();
	for (const entry of value) {
		if (!isHeaderName(entry))
			throw new GraxiaConfigError(
				`signing.skipHeaders holds ${JSON.stringify(entry)}, which is not a header name.`,
			);
		skip.add(entry.toLowerCase());
	}
	if (skip.size > MAX_COVERED_HEADERS)
		throw new GraxiaConfigError(
			`signing.skipHeaders names ${skip.size} headers; at most ${MAX_COVERED_HEADERS}.`,
		);
	return skip;
}

/** The `signing` option, checked. */
function signingOf(signing: unknown) {
	if (signing !== undefined && (typeof signing !== 'object' || !signing))
		throw new GraxiaConfigError(
			'The signing option of createRouter must be an object, such as { ttlSeconds: 30 }.',
		);
	const {
		ttlSeconds,
		version = 2,
		skipHeaders,
		bindSocketOperation = false,
	} = (signing ?? {}) as SigningOptions;
	if (typeof bindSocketOperation !== 'boolean')
		throw new GraxiaConfigError(
			`signing.bindSocketOperation must be true or false, not ${JSON.stringify(bindSocketOperation)}.`,
		);
	if (bindSocketOperation && version === 1)
		throw new GraxiaConfigError(
			'signing.bindSocketOperation needs signing.version 2: a socket token that is bound to its operation also covers the upgrade headers.',
		);
	if (version !== 1 && version !== 2)
		throw new GraxiaConfigError(
			`signing.version must be 1 or 2, not ${JSON.stringify(version)}.`,
		);
	if (
		ttlSeconds !== undefined &&
		(typeof ttlSeconds !== 'number' ||
			!Number.isFinite(ttlSeconds) ||
			ttlSeconds <= 0)
	)
		throw new GraxiaConfigError(
			'signing.ttlSeconds must be a positive number of seconds, such as 30.',
		);
	const skip = skipOf(skipHeaders);
	return { ttlSeconds, version, skip, bindSocketOperation } as const;
}

/**
 * Counts, when the router is created, the headers a v2 token would cover on
 * the busiest subgraph (what `propagate` names, plus the router's own
 * `content-type`, `accept`, `x-request-id` and `traceparent`, minus
 * `signing.skipHeaders`) and refuses a count a token cannot carry, so the
 * limit shows at start and not on a request. A header a plugin adds is
 * checked when it is signed.
 */
export function assertCoverage(
	keys: unknown,
	signing: unknown,
	lists: Propagation,
): void {
	if (keys === undefined) return;
	const { version, skip } = signingOf(signing);
	if (version === 1) return;
	for (const subgraph of ['', ...lists.named]) {
		const names = new Set(
			[...BUILT_IN_HEADERS, ...lists.request(subgraph)].filter(
				(name) => !skip.has(name),
			),
		);
		const long = [...names].find(
			(name) => name.length > MAX_HEADER_NAME_LENGTH,
		);
		if (long)
			throw new GraxiaConfigError(
				`The header "${long.slice(0, 40)}..." is over ${MAX_HEADER_NAME_LENGTH} characters, which a v2 token cannot cover. Add it to signing.skipHeaders, stop propagating it, or set signing.version to 1.`,
			);
		if (names.size > MAX_COVERED_HEADERS)
			throw new GraxiaConfigError(
				`The calls to ${subgraph ? `the ${subgraph} subgraph` : 'a subgraph'} would be signed over ${names.size} headers; a v2 token covers at most ${MAX_COVERED_HEADERS}. Add some to signing.skipHeaders, propagate fewer headers, or set signing.version to 1.`,
			);
	}
}

/**
 * Signs the body of a call to the named subgraph: the token of
 * `x-graxia-subgraph-token`. Each token has its own nonce. For a socket
 * (`ws`) the token covers the connection, not a body: it goes in the
 * `connection_init` payload. A v2 token also covers `call.headers`.
 */
export type Signer = (
	subgraph: string,
	body: string,
	call?: SignCall,
) => Promise<string>;

/** The operation a `subscribe` payload (the signed body of a socket call) carries. */
function operationOf(body: string): OperationParams {
	const payload: unknown = JSON.parse(body);
	return typeof payload === 'object' && payload !== null
		? (payload as OperationParams)
		: {};
}

/**
 * The signer of the `keys` and `signing` options: a token signed with the
 * current key, with a nonce of its own, so a subgraph that keeps a nonce
 * cache accepts it once. A key that cannot sign and a wrong `signing` are
 * refused here, when the router is created.
 */
export function signerOf(keys: unknown, signing: unknown): Signer | undefined {
	const { ttlSeconds, version, skip, bindSocketOperation } = signingOf(signing);
	if (keys === undefined) {
		if (signing === undefined) return undefined;
		throw new GraxiaConfigError(
			'The signing option of createRouter needs the keys option: without a key no call is signed.',
		);
	}
	if (typeof keys !== 'object' || keys === null)
		throw new GraxiaConfigError(
			'The keys option of createRouter must be a subgraph key, { kid, secret }, or a key set, { current, previous? }.',
		);
	const key = keys as SubgraphKey | SubgraphKeySet;
	assertSigningKey(key);
	return (name, body, call) => {
		const subject = call?.ws ? { ws: true as const } : { body };
		const common = { name, key, ttlSeconds, nonce: true } as const;
		// A bound socket token also carries the subscribe message's operation.
		const bound =
			call?.ws && bindSocketOperation
				? { operation: operationOf(body) }
				: undefined;
		if (version === 1) return signSubgraphToken({ ...common, ...subject });
		// A v2 token covers the call's headers (a socket's: its upgrade's).
		return signSubgraphToken(
			call?.headers
				? {
						...common,
						...subject,
						...bound,
						coverHeaders: signedNames(call.headers, skip),
						headers: call.headers,
					}
				: { ...common, ...subject, coverHeaders: [] },
		);
	};
}

/**
 * The router's last built-in around a subgraph call: it runs after the
 * `onSubgraphRequest` hook of every plugin and sets the token over the body
 * the call sends, so no hook forges or replaces it. Each attempt of a call is
 * signed again: a retry carries a new nonce.
 */
export function signing(sign: Signer): RouterPlugin {
	return {
		name: 'router:sign',
		async onSubgraphRequest({ subgraph, body, headers, transport }) {
			headers.set(
				SUBGRAPH_TOKEN_HEADER,
				await sign(subgraph, body, {
					ws: transport === 'ws',
					headers: transport === 'ws' ? upgradeHeaders(headers) : headers,
				}),
			);
		},
	};
}
