import type { CacheSetOptions, KeyValueCache } from '@softistx/graxia';
import { SUBGRAPH_TOKEN_PARAM } from '../token/payload';
import {
	checkOpenedToken,
	type OpenedToken,
	openToken,
	type SubgraphTokenVerdict,
} from '../token/verify';
import { readBody } from './body';
import type { ResolvedSubgraphAuth } from './options';
import type { Refusal } from './refusal';

/** How a call stands: signed by the router, or refused for a reason. */
export type Standing =
	| {
			signed: true;
			/** The token's expiry, in seconds since the epoch; it gates acceptance only, a socket's deadline does not follow it. */
			exp: number;
			/** The digest of the one operation a v3 socket token opens; `undefined` for an unbound token. */
			operation?: string;
	  }
	| { signed: false; refusal: Refusal };

const refused = (refusal: Refusal): Standing => ({ signed: false, refusal });

/** The non-atomic fallback for a cache without `add`: true when the key was absent. */
async function spendByReadThenWrite(
	nonces: KeyValueCache,
	key: string,
	ttl: CacheSetOptions,
): Promise<boolean> {
	if ((await nonces.get(key)) !== undefined) return false;
	await nonces.set(key, '1', ttl);
	return true;
}

/** Spends the token's nonce: a refusal when it has none or was seen before. */
async function spendNonce(
	config: ResolvedSubgraphAuth,
	verdict: Extract<SubgraphTokenVerdict, { ok: true }>,
): Promise<Standing> {
	const { nonces } = config;
	const signed: Standing = {
		signed: true,
		exp: verdict.exp,
		...(verdict.operation === undefined
			? {}
			: { operation: verdict.operation }),
	};
	if (!nonces) return signed;
	if (verdict.nonce === undefined) {
		return refused({
			code: 'SUBGRAPH_TOKEN_INVALID',
			reason: 'the token has no nonce and this subgraph keeps a nonce cache',
			fix: 'This subgraph keeps a nonce cache: sign each call with signSubgraphToken({ nonce: true }).',
		});
	}
	const key = `graxia:subgraph-token:${config.name}:${verdict.kid}:${verdict.nonce}`;
	const left = verdict.exp + config.skewSeconds - config.now() / 1000;
	const ttl = { ttlMs: Math.ceil(Math.max(1, left + 1) * 1000) };
	// `add` stores only an absent nonce in one atomic step, so two copies of a
	// token arriving together cannot both pass. A cache without `add` falls back
	// to read then write, which is not atomic.
	const fresh = nonces.add
		? await nonces.add(key, '1', ttl)
		: await spendByReadThenWrite(nonces, key, ttl);
	if (!fresh) {
		return refused({
			code: 'SUBGRAPH_TOKEN_INVALID',
			reason: 'the nonce was already used',
			fix: 'This token was already used: sign a new token, with a new nonce, for each call.',
		});
	}
	return signed;
}

const standingOf = (
	config: ResolvedSubgraphAuth,
	verdict: SubgraphTokenVerdict,
): Standing | Promise<Standing> =>
	verdict.ok
		? spendNonce(config, verdict)
		: refused({ code: verdict.code, reason: verdict.reason });

/** A refusal when the token is older than `minTokenVersion`. */
function tooOld(config: ResolvedSubgraphAuth, { parsed }: OpenedToken) {
	if (parsed.version >= config.minTokenVersion) return undefined;
	return refused({
		code: 'SUBGRAPH_TOKEN_INVALID',
		reason: `the token is v${parsed.version} and this subgraph takes v${config.minTokenVersion} or later (minTokenVersion)`,
		fix: 'This subgraph takes v2 tokens only: upgrade the router that signs the call (signing.version 2, the default) or sign with coverHeaders.',
	});
}

/** A refusal when the token is bound to an operation: only a socket opens one. */
function socketOnly({ parsed }: OpenedToken) {
	if (parsed.version < 3) return undefined;
	return refused({
		code: 'SUBGRAPH_TOKEN_INVALID',
		reason: 'a v3 token binds a WebSocket to one operation, not a body',
		fix: 'A v3 token opens one subscription over a WebSocket: send an HTTP call with a v1 or v2 token.',
	});
}

/** A refusal when `requireBoundSockets` is on and the socket's token is not bound to an operation. */
function unbound(config: ResolvedSubgraphAuth, { parsed }: OpenedToken) {
	if (!config.requireBoundSockets || parsed.version === 3) return undefined;
	return refused({
		code: 'SUBGRAPH_TOKEN_INVALID',
		reason: `the token is v${parsed.version} and this subgraph takes sockets bound to an operation only (requireBoundSockets)`,
		fix: 'This subgraph takes a socket token bound to its operation: sign the router with signing.bindSocketOperation, or sign with signSubgraphToken({ ws: true, operation, coverHeaders, headers }).',
	});
}

/** A refusal when a `signedHeaders` entry is on the request and the token does not cover it. */
function uncovered(
	config: ResolvedSubgraphAuth,
	{ parsed }: OpenedToken,
	headers: Headers,
) {
	const missed = config.signedHeaders.find(
		(name) => headers.has(name) && !parsed.headers.includes(name),
	);
	if (missed === undefined) return undefined;
	return refused({
		code: 'SUBGRAPH_TOKEN_INVALID',
		reason: `the request carries the header ${missed} and the v${parsed.version} token does not cover it (signedHeaders)`,
		fix: `The ${missed} header must be signed: sign the call with a v2 token that covers it (signSubgraphToken({ coverHeaders: ['${missed}'], headers })), or remove the header.`,
	});
}

/** Checks the token of an HTTP call against the body the request carries. */
export async function checkHttp(
	config: ResolvedSubgraphAuth,
	request: Request,
	token: string,
): Promise<Standing> {
	if (request.method !== 'POST') {
		return refused({
			code: 'SUBGRAPH_TOKEN_INVALID',
			reason: `the method is ${request.method}, not POST`,
			fix: 'Send a signed call with POST: the token covers the request body, and a GET has none.',
		});
	}
	// The shape and the key id first: a token that cannot be right costs no body read and no hash.
	const opened = openToken(token, config.keys);
	if (typeof opened === 'string') {
		return refused({ code: 'SUBGRAPH_TOKEN_INVALID', reason: opened });
	}
	// What the token says is enough to refuse: no body is read and no hash taken.
	const stale =
		socketOnly(opened) ??
		tooOld(config, opened) ??
		uncovered(config, opened, request.headers);
	if (stale) return stale;
	const body = await readBody(request, config.maxBodyBytes);
	if (!body) {
		return refused({
			code: 'SUBGRAPH_TOKEN_INVALID',
			reason: `the body is over ${config.maxBodyBytes} bytes`,
			fix: `The body is over the ${config.maxBodyBytes} bytes subgraphAuth hashes; send a smaller operation or raise maxBodyBytes (and limits.bodyBytes).`,
		});
	}
	return standingOf(
		config,
		await checkOpenedToken(
			opened,
			config.name,
			{ body },
			config,
			config.now,
			request.headers,
		),
	);
}

/**
 * Checks the token a socket sent in its `connection_init` payload, against
 * the headers of its upgrade request. The
 * standing is worked out once per connection (per payload object) and kept
 * for its operations, so a socket outlives its token.
 */
export function socketChecker(config: ResolvedSubgraphAuth) {
	const known = new WeakMap<object, Promise<Standing>>();
	return (
		connectionParams: Readonly<Record<string, unknown>>,
		upgrade: Headers,
	) => {
		let standing = known.get(connectionParams);
		if (!standing) {
			standing = checkSocket(
				config,
				connectionParams[SUBGRAPH_TOKEN_PARAM],
				upgrade,
			);
			known.set(connectionParams, standing);
		}
		return standing;
	};
}

async function checkSocket(
	config: ResolvedSubgraphAuth,
	token: unknown,
	upgrade: Headers,
): Promise<Standing> {
	if (token === undefined || token === null) {
		return refused({
			code: 'SUBGRAPH_TOKEN_REQUIRED',
			reason: 'the connection_init payload has no token',
		});
	}
	const opened = openToken(token, config.keys);
	if (typeof opened === 'string') {
		return refused({ code: 'SUBGRAPH_TOKEN_INVALID', reason: opened });
	}
	// The token covers the upgrade request's headers, as an HTTP call's covers its own.
	const stale =
		tooOld(config, opened) ??
		unbound(config, opened) ??
		uncovered(config, opened, upgrade);
	if (stale) return stale;
	return standingOf(
		config,
		await checkOpenedToken(
			opened,
			config.name,
			{ ws: true },
			config,
			config.now,
			upgrade,
		),
	);
}
