import {
	createStateKey,
	definePlugin,
	type GraxiaPlugin,
	webSocketKey,
} from '@softistx/graxia';
import { SUBGRAPH_TOKEN_HEADER } from '../token/payload';
import { checkHttp, type Standing, socketChecker } from './check';
import { selectsFederationField } from './federation-fields';
import { resolveSubgraphAuth, type SubgraphAuthOptions } from './options';
import {
	escapeReason,
	type Refusal,
	refusalError,
	refusalResponse,
} from './refusal';
import { socketAge } from './socket-age';
import { boundStream } from './sse-age';

const standingKey = createStateKey<Standing>('subgraphAuth');

const REQUIRED: Refusal = {
	code: 'SUBGRAPH_TOKEN_REQUIRED',
	reason: 'the request has no subgraph token',
};

const SOCKET_REQUIRED: Refusal = {
	code: 'SUBGRAPH_TOKEN_REQUIRED',
	reason: 'the connection_init has no payload, so no token',
};

/** A WebSocket handshake is a GET: an `Upgrade` header on a POST is an HTTP call like any other. */
const isUpgrade = (request: Request): boolean =>
	request.method === 'GET' &&
	request.headers.get('upgrade')?.toLowerCase() === 'websocket';

/**
 * Lets only the router call a subgraph. The router signs each call with
 * `signSubgraphToken` (from `@softistx/graxia-federation/token`); this plugin
 * checks the token against the request body, this subgraph's `name` and the
 * `keys`, and answers 401 with `SUBGRAPH_TOKEN_REQUIRED`,
 * `SUBGRAPH_TOKEN_INVALID` or `SUBGRAPH_TOKEN_EXPIRED` otherwise.
 *
 * - `protect: 'all'` (default) refuses every unsigned request before its
 *   body is read. `'federation'` refuses only an unsigned `_entities` or
 *   `_service`, for a subgraph that is also a public API. A token that is
 *   sent and wrong is refused in both.
 * - `_service { sdl }` therefore answers signed calls only, and answers them
 *   when `introspection` is off too: the router reads the SDL in production.
 * - Over a WebSocket the token comes in the `connection_init` payload
 *   (`graxiaSubgraphToken`, signed with `{ ws: true }`); it is checked at
 *   `connection_init`, before the acknowledgement (needs `@softistx/graxia`
 *   0.18): a wrong token, or none under `protect: 'all'`, closes the socket
 *   with 4401. Under `protect: 'federation'` an unsigned socket still opens
 *   and only its federation fields are refused. The standing holds for the
 *   connection: a refused socket reconnects with a new token.
 * - A socket lives at most `maxConnectionAgeSeconds` (`maxTtlSeconds` by
 *   default) from its first operation, whatever its token's expiry (which
 *   only gates the acceptance): then it closes with 4403, and an operation
 *   sent past that moment is refused as expired.
 * - An event stream (`text/event-stream`) opened with a router token is
 *   bounded by the same option, from the moment the subscription opens: it
 *   ends with a last `next` event whose error has the code
 *   `SUBGRAPH_TOKEN_EXPIRED`, then `complete`.
 * - `nonces` makes each token single-use.
 * - `onRefused` is told of each refused call (a socket refused at `connection_init` included) (its code, a log-safe reason, the
 *   request), for logs and metrics; it never changes the answer.
 *
 * Put it first in `plugins`.
 *
 * @example
 * const graxia = createGraxia({
 *   schema,
 *   plugins: [
 *     subgraphAuth({
 *       name: 'products',
 *       keys: { current: { kid: '2026-11', secret: process.env.SUBGRAPH_SECRET! } },
 *     }),
 *   ],
 * });
 * @throws {GraxiaConfigError} on a name that is not one line, no key, two
 * keys with one key id, a secret under 32 bytes, or an option out of range.
 */
export function subgraphAuth(
	options: SubgraphAuthOptions,
): GraxiaPlugin<unknown, Record<never, never>, 'subgraph-auth'> {
	const config = resolveSubgraphAuth(options);
	const checkSocket = socketChecker(config);
	const watchAge = socketAge(config);
	const everything = config.protect === 'all';
	// Observability only: a callback that throws or rejects never changes the refusal.
	const report = async (request: Request, refusal: Refusal) => {
		if (!config.onRefused) return;
		try {
			await config.onRefused({
				code: refusal.code,
				reason: escapeReason(refusal.reason),
				request,
			});
		} catch {}
	};

	return definePlugin<unknown>()({
		name: 'subgraph-auth',
		enforce: 'pre',
		async onRequest({ request, state, respond }) {
			// A socket has no token yet: its operations are judged from connection_init.
			if (isUpgrade(request)) return;
			const token = request.headers.get(SUBGRAPH_TOKEN_HEADER);
			if (token === null) {
				if (everything) {
					await report(request, REQUIRED);
					respond(refusalResponse(request, REQUIRED));
				}
				return;
			}
			const standing = await checkHttp(config, request, token);
			if (standing.signed) state.set(standingKey, standing);
			else {
				await report(request, standing.refusal);
				respond(refusalResponse(request, standing.refusal));
			}
		},
		// A socket is judged once, at connection_init, before the acknowledgement:
		// a wrong token (or none, under protect: 'all') closes it with 4401. The
		// standing is kept per payload object, so the operations reuse it and the
		// token's nonce is spent once.
		async onConnect({ connectionParams, request, refuse }) {
			// No payload, no token: the same refusal as a payload without one.
			const standing = connectionParams
				? await checkSocket(connectionParams)
				: ({ signed: false, refusal: SOCKET_REQUIRED } as const);
			if (standing.signed) return;
			if (everything || standing.refusal.code !== 'SUBGRAPH_TOKEN_REQUIRED') {
				await report(request, standing.refusal);
				refuse();
			}
		},
		async onParams({ state, connectionParams }) {
			// Set for a socket operation only, and never forgeable over HTTP.
			if (connectionParams) {
				const standing = await checkSocket(connectionParams);
				state.set(standingKey, watchAge(connectionParams, standing, state));
			}
		},
		// A signed event stream ends at the age limit; a socket is bounded by its own timer.
		onSubscribe({ state }) {
			if (!state.get(standingKey)?.signed || state.get(webSocketKey)) return;
			return ({ result, setResult }) => {
				if (result)
					setResult(boundStream(result, config.maxConnectionAgeSeconds));
			};
		},
		// A socket is refused here, not in onParams: over a socket, core
		// answers an onParams `respond` with a generic error that loses the code.
		async onValidate({ state, document, refuse, request }) {
			const standing = state.get(standingKey);
			if (standing?.signed) return;
			// A socket's wrong token is refused whatever the operation, as over HTTP.
			const wrong =
				standing && standing.refusal.code !== 'SUBGRAPH_TOKEN_REQUIRED';
			if (everything || wrong || selectsFederationField(document)) {
				// `refuse`, not `setResult`: no later plugin can replace the refusal.
				const refusal = standing?.refusal ?? REQUIRED;
				await report(request, refusal);
				refuse([refusalError(refusal)]);
			}
		},
	});
}
