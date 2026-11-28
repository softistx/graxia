import type { GraphQLParams, RequestState, StateKey } from '@softistx/graxia';
import { operationDigest } from '../token/operation';
import { type Standing, socketChecker } from './check';
import type { ResolvedSubgraphAuth } from './options';
import type { Refusal } from './refusal';
import { socketAge } from './socket-age';

const SOCKET_REQUIRED: Refusal = {
	code: 'SUBGRAPH_TOKEN_REQUIRED',
	reason: 'the connection_init has no payload, so no token',
};

const OTHER_OPERATION: Refusal = {
	code: 'SUBGRAPH_TOKEN_INVALID',
	reason: 'the operation differs from the one the token was signed for',
	fix: 'This socket token is bound to one operation: open a socket with a token signed for this operation.',
};

const SECOND_OPERATION: Refusal = {
	code: 'SUBGRAPH_TOKEN_INVALID',
	reason: "the socket's token was already used for an operation",
	fix: 'This socket token opens one operation: open a new socket, with a new token, for each subscription.',
};

/**
 * A bound socket (a v3 token) takes the one operation it was signed for, and
 * only once: another operation, or a second one, turns the standing into a
 * refusal that `onValidate` serves.
 */
function operationGuard() {
	const spent = new WeakSet<object>();
	return async (
		standing: Standing,
		connectionParams: object,
		params: GraphQLParams,
	): Promise<Standing> => {
		if (!standing.signed || standing.operation === undefined) return standing;
		const matches = standing.operation === (await operationDigest(params));
		if (!matches) return { signed: false, refusal: OTHER_OPERATION };
		if (spent.has(connectionParams)) {
			return { signed: false, refusal: SECOND_OPERATION };
		}
		spent.add(connectionParams);
		return standing;
	};
}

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
	const bindOperation = operationGuard();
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
			params,
		}: {
			request: Request;
			params: GraphQLParams;
			state: RequestState;
			connectionParams?: Readonly<Record<string, unknown>> | undefined;
		}) {
			// Set for a socket operation only, and never forgeable over HTTP.
			if (connectionParams) {
				const standing = await checkSocket(connectionParams, request.headers);
				const aged = watchAge(connectionParams, standing, state);
				state.set(
					standingKey,
					await bindOperation(aged, connectionParams, params),
				);
			}
		},
	};
}
