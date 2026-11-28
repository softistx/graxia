import { SubgraphError } from '../../errors';
import { DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES } from '../../options';
import { asResult, messageTooBig } from '../response';
import {
	end,
	failure,
	OPERATION_ID,
	push,
	refuse,
	SOCKET_AGE_CODE,
	type Socket,
	SocketAged,
	shut,
} from './state';

/** One message of the server. */
export interface Message {
	readonly type: string;
	readonly id?: unknown;
	readonly payload?: unknown;
}

/** One message of the server, parsed, or `undefined` when it is not one. */
export function parse(data: unknown): Message | undefined {
	if (typeof data !== 'string') return undefined;
	try {
		const message: unknown = JSON.parse(data);
		if (typeof message === 'object' && message !== null && 'type' in message)
			return message as { type: string };
	} catch {
		// Not JSON: ignored like any unknown message.
	}
	return undefined;
}

/** The socket closed: before the acknowledgement it is a refusal; after it, 4403 is the socket's age limit ({@link SocketAged}), any other code an early end. */
export function onClose(ctx: Socket, code: number): void {
	if (ctx.ended) return;
	const { subgraph } = ctx.target;
	let message = `The ${subgraph} subgraph closed the subscription before completing it (code ${code}).`;
	if (!ctx.acked)
		message =
			code === 1006
				? `The ${subgraph} subgraph could not be reached ${ctx.target.where}.`
				: code === 4401 || code === 4403
					? `The ${subgraph} subgraph refused the connection (code ${code}): the router's token or credentials were not accepted.`
					: `The ${subgraph} subgraph closed the connection before accepting it (code ${code}).`;
	const error =
		ctx.acked && code === SOCKET_AGE_CODE
			? new SocketAged(subgraph, message)
			: failure(subgraph, message);
	ctx.ready.reject(error);
	end(ctx, error);
	ctx.open.abort();
}

/** The bytes of a message as received. */
function byteLength(data: unknown): number {
	if (typeof data === 'string') return Buffer.byteLength(data);
	if (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
		return data.byteLength;
	return data instanceof Blob ? data.size : 0;
}

/** One `next` or `error` message of the operation. */
function onResult(ctx: Socket, message: Message, size: number): void {
	const result = asResult(
		message.type === 'next'
			? message.payload
			: { data: null, errors: message.payload },
	);
	if (result) {
		push(ctx, result, message.type === 'error', size);
		return;
	}
	const { subgraph } = ctx.target;
	end(
		ctx,
		new SubgraphError(
			'SUBGRAPH_BAD_RESPONSE',
			subgraph,
			`The ${subgraph} subgraph sent a message that is not a GraphQL response.`,
		),
	);
	void shut(ctx);
}

/** The acknowledgement: the operation is subscribed once, however many acks come. */
function onAck(ctx: Socket): void {
	if (ctx.acked) return;
	ctx.acked = true;
	ctx.open.established();
	ctx.socket.send(
		JSON.stringify({
			type: 'subscribe',
			id: OPERATION_ID,
			payload: JSON.parse(ctx.body),
		}),
	);
	if (ctx.upstream) ctx.ready.resolve(ctx.upstream);
}

export function onMessage(ctx: Socket, data: unknown): void {
	// One message holds at most the subgraph's `maxResponseBytes`, as one HTTP body does.
	const max =
		ctx.target.maxResponseBytes ?? DEFAULT_SUBGRAPH_MAX_RESPONSE_BYTES;
	if (byteLength(data) > max) {
		refuse(ctx, messageTooBig(ctx.target.subgraph, 'message', max));
		return;
	}
	const message = parse(data);
	if (!message) return;
	if (message.type === 'connection_ack') onAck(ctx);
	else if (message.type === 'ping')
		ctx.socket.send(JSON.stringify({ type: 'pong' }));
	else if (
		(message.type === 'next' || message.type === 'error') &&
		message.id === OPERATION_ID
	)
		onResult(ctx, message, byteLength(data));
	else if (message.type === 'complete' && message.id === OPERATION_ID) {
		end(ctx);
		ctx.socket.close(1000);
	}
}
