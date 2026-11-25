import {
	type RequestState,
	type WebSocketHandle,
	webSocketKey,
} from '@softistx/graxia';
import type { Standing } from './check';
import type { ResolvedSubgraphAuth } from './options';
import type { Refusal } from './refusal';

/** The close code of a socket that outlived its token (the graphql-transport-ws "Forbidden"). */
export const AGE_CLOSE_CODE = 4403;

const MAX_TIMER_MS = 2_147_483_647;

export const OVER_AGE_REFUSAL: Refusal = {
	code: 'SUBGRAPH_TOKEN_EXPIRED',
	reason: 'the connection outlived maxConnectionAgeSeconds',
	fix: 'This connection outlived its token: open a new socket with a new token. A socket lives at most maxConnectionAgeSeconds after connection_init.',
};

const OVER_AGE: Standing = { signed: false, refusal: OVER_AGE_REFUSAL };

/**
 * Bounds the life of the sockets opened with a router token. The first time
 * it sees a connection's standing (at `connection_init`) it starts a timer that closes the socket
 * with 4403 at the deadline, `maxConnectionAgeSeconds` after that moment;
 * later it refuses any operation that arrives past the deadline. The token's
 * own expiry gates the acceptance of the connection (checked before), not the
 * life of the socket: a router that signs short tokens would otherwise lose
 * every subscription at the token's expiry. The timer is cleared when the
 * socket closes.
 */
export function socketAge(config: ResolvedSubgraphAuth) {
	const deadlines = new WeakMap<object, number>();
	return (
		connectionParams: object,
		standing: Standing,
		state: RequestState,
	): Standing => {
		if (!standing.signed) return standing;
		let deadline = deadlines.get(connectionParams);
		if (deadline === undefined) {
			deadline = config.now() + config.maxConnectionAgeSeconds * 1000;
			deadlines.set(connectionParams, deadline);
			const socket = state.get(webSocketKey);
			if (socket) schedule(socket, deadline - config.now());
		}
		return config.now() >= deadline ? OVER_AGE : standing;
	};
}

function schedule(socket: WebSocketHandle, delayMs: number): void {
	if (socket.signal.aborted) return;
	const close = () =>
		socket.close(
			AGE_CLOSE_CODE,
			'The connection outlived its subgraph token: reconnect with a new one.',
		);
	const timer = setTimeout(close, Math.min(Math.max(delayMs, 0), MAX_TIMER_MS));
	socket.signal.addEventListener('abort', () => clearTimeout(timer), {
		once: true,
	});
}
