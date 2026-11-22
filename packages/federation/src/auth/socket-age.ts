import {
	type RequestState,
	type WebSocketHandle,
	webSocketKey,
} from '@softistx/graxia';
import type { Standing } from './check';
import type { ResolvedSubgraphAuth } from './options';

/** The close code of a socket that outlived its token (the graphql-transport-ws "Forbidden"). */
export const AGE_CLOSE_CODE = 4403;

const MAX_TIMER_MS = 2_147_483_647;

const OVER_AGE: Standing = {
	signed: false,
	refusal: {
		code: 'SUBGRAPH_TOKEN_EXPIRED',
		fix: 'This connection outlived its token: open a new socket with a new token. A socket lives at most maxConnectionAgeSeconds, and never past its token expiry plus the skew.',
	},
};

/**
 * Bounds the life of the sockets opened with a router token. The first time
 * it sees a connection's standing it starts a timer that closes the socket
 * with 4403 at the deadline, the sooner of `maxConnectionAgeSeconds` after
 * that moment and the token's expiry plus the skew; later it refuses any
 * operation that arrives past the deadline. The timer is cleared when the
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
			deadline = Math.min(
				config.now() + config.maxConnectionAgeSeconds * 1000,
				(standing.exp + config.skewSeconds) * 1000,
			);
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
