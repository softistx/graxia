import { SubgraphError } from '../../errors';
import type { SubgraphTarget } from '../call';
import type { SubgraphResult } from '../response';
import { DONE, type Link, type Upstream } from '../upstream';

/** The id of the one operation of a socket: the router opens one socket per subscription. */
export const OPERATION_ID = '1';

/** The most results a socket may hold for a client that reads slowly; past it the subscription fails. */
export const MAX_BUFFERED = 1_000;

/** The most bytes (of the messages as received) a socket may hold for a client that reads slowly; past it the subscription fails. */
export const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

export function failure(
	subgraph: string,
	message: string,
	cause?: unknown,
): SubgraphError {
	return new SubgraphError('SUBGRAPH_UNAVAILABLE', subgraph, message, {
		cause,
	});
}

/** The close code of a socket that reached its age limit (graphql-transport-ws "Forbidden"): a subgraph's `maxConnectionAgeSeconds`. */
export const SOCKET_AGE_CODE = 4403;

/**
 * What ends a stream whose socket the subgraph closed after the
 * acknowledgement with {@link SOCKET_AGE_CODE}: it reached its age limit.
 * {@link reconnecting} reopens the subscription on it; unhandled it reads as
 * any early close.
 */
export class SocketAged extends SubgraphError {
	constructor(subgraph: string, message: string) {
		super('SUBGRAPH_UNAVAILABLE', subgraph, message);
	}
}

/** The state one socket's handlers share: plain data, changed by the functions below. */
export interface Socket {
	readonly target: SubgraphTarget;
	readonly open: Link;
	readonly socket: WebSocket;
	readonly body: string;
	readonly max: number;
	readonly maxBytes: number;
	readonly queue: {
		item: IteratorResult<SubgraphResult, void>;
		size: number;
	}[];
	/** The bytes of the results in `queue`. */
	held: number;
	readonly ready: PromiseWithResolvers<Upstream>;
	upstream: Upstream | undefined;
	failed: unknown;
	waiting: PromiseWithResolvers<void> | undefined;
	ended: boolean;
	acked: boolean;
}

/** Ends the stream, with the error a reader sees after the results already held. */
export function end(ctx: Socket, error?: unknown): void {
	if (ctx.ended) return;
	ctx.ended = true;
	ctx.failed = error;
	ctx.waiting?.resolve();
}

/** Tells the subgraph the operation is over, then closes the socket. */
export async function shut(ctx: Socket): Promise<void> {
	const { socket } = ctx;
	end(ctx);
	ctx.open.abort();
	if (socket.readyState === WebSocket.OPEN)
		socket.send(JSON.stringify({ type: 'complete', id: OPERATION_ID }));
	if (socket.readyState < WebSocket.CLOSING) socket.close(1000);
}

/** Fails the opening (or the stream) with `error`, and closes the socket. */
export function refuse(ctx: Socket, error: unknown): void {
	const { subgraph, where } = ctx.target;
	const named = ctx.open.explain(error, () =>
		failure(
			subgraph,
			`The ${subgraph} subgraph could not be reached ${where}.`,
			error,
		),
	);
	ctx.ready.reject(named);
	end(ctx, named);
	void shut(ctx);
}

/**
 * Holds one result of `size` bytes for the reader, or fails the stream when the
 * reader is too far behind: more than `max` results, or more than `maxBytes`
 * bytes (a result that arrives when nothing is held is kept, however large:
 * the reader is not behind).
 */
export function push(
	ctx: Socket,
	result: SubgraphResult,
	last: boolean,
	size = 0,
): void {
	const { subgraph } = ctx.target;
	const tooMany = ctx.queue.length >= ctx.max;
	const tooBig = ctx.queue.length > 0 && ctx.held + size > ctx.maxBytes;
	if (tooMany || tooBig) {
		end(
			ctx,
			failure(
				subgraph,
				tooMany
					? `The ${subgraph} subscription is more than ${ctx.max} results ahead of its client.`
					: `The ${subgraph} subscription is more than ${ctx.maxBytes} bytes ahead of its client.`,
			),
		);
		void shut(ctx);
		return;
	}
	ctx.queue.push({ item: { done: false, value: result }, size });
	ctx.held += size;
	// An `error` message ends the operation: no `complete` follows.
	if (last) end(ctx);
	else ctx.waiting?.resolve();
}

/** The next result held, or what ended the stream; waits when there is none yet. */
export async function readNext(
	ctx: Socket,
): Promise<IteratorResult<SubgraphResult, void>> {
	for (;;) {
		const held = ctx.queue.shift();
		if (held) {
			ctx.held -= held.size;
			return held.item;
		}
		if (ctx.ended) {
			if (ctx.failed) throw ctx.failed;
			return DONE;
		}
		ctx.waiting = Promise.withResolvers<void>();
		await ctx.waiting.promise;
	}
}
