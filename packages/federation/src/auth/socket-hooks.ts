import type { RequestState, StateKey } from '@softistx/graxia';
import { type Standing, socketChecker } from './check';
import type { ResolvedSubgraphAuth } from './options';
import type { Refusal } from './refusal';
import { socketAge } from './socket-age';

const SOCKET_REQUIRED: Refusal = {
	code: 'SUBGRAPH_TOKEN_REQUIRED',
	reason: 'the connection_init has no payload, so no token',
};

/**
 * The hooks that judge a WebSocket. At `connection_init`, before the
 * acknowledgement, a wrong token (or none, under `protect: 'all'`) closes the
 * socket with 4401, and a signed one starts the socket's age clock. The
 * standing is kept per payload object, so the operations reuse it and the
 * token's nonce is spent once.
 */
export function socketHooksOf(
	config: ResolvedSubgraphAuth,
	standingKey: StateKey<Standing>,
	report: (request: Request, refusal: Refusal) => Promise<void>,
) {
	const checkSocket = socketChecker(config);
	const watchAge = socketAge(config);
	const everything = config.protect === 'all';
	return {
		async onConnect({
			connectionParams,
			request,
			state,
			refuse,
		}: {
			connectionParams: Readonly<Record<string, unknown>> | undefined;
			request: Request;
			state: RequestState;
			refuse(): void;
		}) {
			// No payload, no token: the same refusal as a payload without one.
			const standing: Standing = connectionParams
				? await checkSocket(connectionParams, request.headers)
				: { signed: false, refusal: SOCKET_REQUIRED };
			if (standing.signed) {
				// The age clock starts here, so an idle socket cannot outlive its token.
				if (connectionParams) watchAge(connectionParams, standing, state);
				return;
			}
			if (everything || standing.refusal.code !== 'SUBGRAPH_TOKEN_REQUIRED') {
				await report(request, standing.refusal);
				refuse();
			}
		},
		async onParams({
			request,
			state,
			connectionParams,
		}: {
			request: Request;
			state: RequestState;
			connectionParams?: Readonly<Record<string, unknown>> | undefined;
		}) {
			// Set for a socket operation only, and never forgeable over HTTP.
			if (connectionParams) {
				const standing = await checkSocket(connectionParams, request.headers);
				state.set(standingKey, watchAge(connectionParams, standing, state));
			}
		},
	};
}
